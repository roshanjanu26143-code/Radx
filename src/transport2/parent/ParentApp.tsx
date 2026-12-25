import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bell, BellRing, Bus, ChevronRight, ChevronUp, House, LogOut, Phone, Route as RouteIcon, UserRound, WifiOff } from 'lucide-react'
import { api, messageOf, store } from '../shared/api'
import { ago, atStop, clock, dayName, directionName, minutesTo, nextStop, planTime, type Trip } from '../shared/types'
import { Crest, Dialog, Install, isApple, isInstalled, Loading, Problem, RouteLine, serverNow, ThemeChoice, useNow } from '../shared/ui'
import BusMap from '../shared/BusMap'
import Welcome, { Password } from './Welcome'
import { busName, pushWorks, SESSION, signOut, switchPush, useHome, useLive, type Child, type Home, type Live, type Notice, type Transport } from './data'

const STALE = 90_000
type Tab = 'home' | 'trips' | 'alerts' | 'account'

export default function ParentApp() {
  const [token, setToken] = useState(() => store.get<string>(SESSION)), [why, setWhy] = useState('')
  if (!token) return <Welcome why={why} done={t => { store.set(SESSION, t); setWhy(''); setToken(t) }}/>
  return <Signed key={token} token={token} out={w => { store.set(SESSION, null); setWhy(w); setToken(null) }}/>
}

function Signed({ token, out }: { token: string; out: (why: string) => void }) {
  const { home, problem, offline, load } = useHome(token, out), [tab, setTab] = useState<Tab>('home'), [picked, setPicked] = useState(() => store.get<string>('transport-parent-child')), [map, setMap] = useState(false)
  const child = home?.children.find(c => c.id === picked) || home?.children.find(c => c.transport) || home?.children[0] || null, { live, offline: liveOffline } = useLive(token, child?.transport ? child.id : null, load)
  const openMap = () => { history.pushState({ map: 1 }, ''); setMap(true) }
  useEffect(() => { const f = () => setMap(false); addEventListener('popstate', f); return () => removeEventListener('popstate', f) }, [])
  useEffect(() => { scrollTo(0, 0) }, [tab])
  if (!home) return problem ? <main className="center"><Problem>{problem}</Problem><button className="btn" onClick={() => void load()}>Try again</button></main> : <Loading label="Opening your children’s transport"/>
  const pick = (id: string) => { setPicked(id); store.set('transport-parent-child', id) }
  if (map && child?.transport && live?.trip) return <FullMap child={child} t={child.transport} live={live} offline={liveOffline} close={() => history.back()}/>
  return <>
    {tab === 'home' && <HomeTab home={home} child={child} pick={pick} live={live} offline={offline || liveOffline} openMap={openMap}/>}
    {tab === 'trips' && <Trips token={token} home={home} child={child} pick={pick}/>}
    {tab === 'alerts' && <Alerts token={token} home={home} reload={load}/>}
    {tab === 'account' && <Account token={token} home={home} out={() => { void signOut(token).then(() => out('')) }} reload={load}/>}
    <nav className="tabs" aria-label="Main">{([['home', 'Home', House], ['trips', 'Trips', RouteIcon], ['alerts', 'Alerts', Bell], ['account', 'Account', UserRound]] as const).map(([k, label, Icon]) => <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}><span className="tab-icon"><Icon size={23} aria-hidden/>{k === 'alerts' && home.unread > 0 && <i className="num">{home.unread > 9 ? '9+' : home.unread}<span className="sr"> new</span></i>}</span>{label}</button>)}</nav>
  </>
}

const Face = ({ child, size = 44 }: { child: Child; size?: number }) => { const [bad, setBad] = useState(false); return child.photo && !bad ? <img className="face" src={child.photo} alt="" width={size} height={size} onError={() => setBad(true)}/> : <span className="face" aria-hidden style={{ width: size, height: size, fontSize: size * .42 }}>{child.name.slice(0, 1).toUpperCase()}</span> }
const classOf = (c: Child) => [c.standard, c.section].filter(Boolean).join(' ')
function Children({ home, child, pick }: { home: Home; child: Child | null; pick: (id: string) => void }) {
  if (home.children.length < 2) return child && <div className="row"><Face child={child} size={54}/><div><b style={{ fontSize: 20 }}>{child.name}</b><br/><span className="soft">{classOf(child)}</span></div></div>
  return <div className="kids" role="tablist" aria-label="Your children">{home.children.map(c => <button key={c.id} role="tab" aria-selected={c.id === child?.id} onClick={() => pick(c.id)}><Face child={c}/><span><b>{c.name.split(' ')[0]}</b><span className="small">{classOf(c)}</span></span></button>)}</div>
}

/** What a parent wants to know first, in one line, and what it rests on in a second one. Nothing here is guessed. */
export function answer(t: Transport, live: Live | null, now: number): { big: string; small: string } {
  const trip = live ? live.trip : t.trip, next = live ? live.next : t.next, mine = trip?.stops.find(s => s.key === t.stop_key)
  if (trip) {
    const morning = trip.direction === 'morning', target = morning && (mine?.arrived_at || mine?.passed) ? trip.stops.find(s => s.key === 'school') : mine, where = target?.key === 'school' ? 'school' : 'your stop'
    if (!morning && mine?.arrived_at) return { big: `Reached your stop at ${clock(mine.arrived_at)}`, small: mine.name }
    if (target?.arrived_at) return { big: `Reached school at ${clock(target.arrived_at)}`, small: `Left your stop at ${clock(mine?.departed_at || mine?.arrived_at)}` }
    if (trip.gps_lost) return { big: 'No signal from the bus', small: live?.position ? `Last seen ${ago(live.position.at, now)}. The place shown may be old.` : 'It has not sent a location yet.' }
    if (target?.eta) { const m = minutesTo(target.eta, now); return { big: m <= 1 ? `Almost at ${where}` : `${m} min to ${where}`, small: `Expected at ${clock(target.eta)}, ${target.basis === 'history' ? 'based on earlier trips' : 'based on its present speed'}` } }
    const at = atStop(trip), to = nextStop(trip)
    return { big: 'The bus is on its way', small: at ? `Now at ${at.name}` : to ? `Next stop ${to.name}. Arrival time not known yet.` : directionName(trip.direction) }
  }
  if (t.bus_status && t.bus_status !== 'active') return { big: 'This bus is not in service', small: 'Please ask the school office about today’s transport.' }
  const done = [...t.today].reverse().find(x => x.status === 'completed')
  if (next) return { big: `${next.direction === 'morning' ? 'Morning' : 'Evening'} trip ${dayName(next.at, now) === 'Today' ? 'at ' + clock(next.at) : ''}`.trim(), small: dayName(next.at, now) === 'Today' ? (Date.parse(next.at) < now ? 'It has not started yet.' : 'You see the bus here as soon as it starts.') : `${dayName(next.at, now)} at ${clock(next.at)}${done ? '. Today’s trips are over.' : ''}` }
  return done ? { big: 'Today’s trip is over', small: `${directionName(done.direction)} ended at ${clock(done.ended_at)}` } : { big: 'No trip is running', small: 'You see the bus here as soon as it starts.' }
}
function Fresh({ live, offline, now }: { live: Live | null; offline: boolean; now: number }) {
  if (offline) return <span className="tag bad"><WifiOff size={16} aria-hidden/>You are offline</span>
  if (!live?.trip) return null
  if (!live.position) return <span className="tag">Waiting for the first location</span>
  const old = now - Date.parse(live.position.at) > STALE
  return <span className={'tag num ' + (old ? 'bad' : 'good')}><span className={'dot' + (old ? '' : ' live')}/>{old ? 'Last seen ' : 'Live, '}{ago(live.position.at, now)}</span>
}
const useBus = (live: Live | null, t: Transport, now: number) => ({ position: live?.position || null, stops: live?.trip?.stops || [], path: live?.path || null, mine: t.stop_key, stale: !live?.position || !!live.trip?.gps_lost || now - Date.parse(live.position.at) > STALE, label: busName(t) })

function HomeTab({ home, child, pick, live, offline, openMap }: { home: Home; child: Child | null; pick: (id: string) => void; live: Live | null; offline: boolean; openMap: () => void }) {
  const now = useNow(), t = child?.transport || null, view = useBus(live, t || ({} as Transport), now)
  const a = t && answer(t, live, now), trip = live?.trip || null
  return <><header className="field home"><div className="wrap stack"><Crest school={home.school}/><Children home={home} child={child} pick={pick}/>
      {t && a ? <div className="stack-s answer" aria-live="polite"><p className="row wrapline" style={{ gap: '6px 12px' }}><b>{busName(t)}</b>{trip && <Fresh live={live} offline={offline} now={now}/>}</p><h1>{a.big}</h1><p>{a.small}</p>{(trip?.delay_minutes || 0) > 0 && <p><b>About {trip!.delay_minutes} min late</b></p>}</div>
        : <div className="stack-s answer"><h1>No school bus assigned</h1><p>{child ? `${child.name.split(' ')[0]} is not on a school bus at the moment. The school office can assign one.` : 'No child is linked to your number in the admission records.'}</p></div>}
    </div></header>
    <main className="main">
      {trip && t && <><button className="map-card" onClick={openMap} aria-label="Open the full map"><BusMap {...view} still/><span className="btn dark">Follow on the map<ChevronRight size={20} aria-hidden/></span></button>
        <section className="stack"><h2>{directionName(trip.direction)}</h2>{trip.stops.length ? <RouteLine trip={trip} mine={t.stop_key}/> : <p className="soft">The school has not placed the stops of this route on the map yet.</p>}</section></>}
      {t && <><section className="stack"><h2>Today</h2><Today t={t} trip={trip}/></section>
        <section className="stack"><h2>Bus and driver</h2><dl className="facts">
          <div><dt>Vehicle</dt><dd><span className="plate">{t.registration}</span></dd></div><div><dt>Route</dt><dd>{t.route || 'Not assigned'}</dd></div><div><dt>Your stop</dt><dd>{t.stop || 'Not chosen yet'}</dd></div>
          <div><dt>Driver</dt><dd className="row" style={{ justifyContent: 'flex-end' }}>{t.driver || 'Not assigned'}{t.driver_phone && <a className="icon-btn call" href={'tel:' + t.driver_phone.replace(/[^\d+]/g, '')} aria-label={`Call ${t.driver}`}><Phone size={20}/></a>}</dd></div></dl></section></>}
      {!home.push && pushWorks() && t && <p className="note"><BellRing size={21} aria-hidden/><span>Turn on notifications under Account to hear when the bus is near.</span></p>}
    </main></>
}
function Today({ t, trip }: { t: Transport; trip: Trip | null }) {
  return <dl className="facts">{(['morning', 'evening'] as const).map(d => { const run = [...t.today].reverse().find(x => x.direction === d), plan = t.plan.find(p => p.direction === d), stop = d === 'morning' ? t.pickup : t.drop
    return <div key={d}><dt>{directionName(d)}<br/><span className="small">{stop ? `${t.stop} at ${planTime(stop)}` : plan ? `Starts at ${planTime(plan.start)}` : 'No timetable'}</span></dt>
      <dd className="num">{run ? run.status === 'running' && trip ? 'On the way' : run.child_at ? <>At your stop {clock(run.child_at)}{d === 'morning' && run.school_at && <><br/>At school {clock(run.school_at)}</>}</> : `Ended ${clock(run.ended_at)}` : <span className="soft">Not started</span>}</dd></div> })}</dl>
}

function FullMap({ child, t, live, offline, close }: { child: Child; t: Transport; live: Live; offline: boolean; close: () => void }) {
  const now = useNow(2000), a = answer(t, live, now), [open, setOpen] = useState(false), sheet = useRef<HTMLElement>(null), [height, setHeight] = useState(200)
  useEffect(() => { const o = new ResizeObserver(() => { if (!open) setHeight(sheet.current!.offsetHeight) }); o.observe(sheet.current!); return () => o.disconnect() }, [open])
  return <div className="full"><BusMap {...useBus(live, t, now)} pad={height + 20}/>
    <button className="icon-btn back" aria-label="Back" onClick={close}><ArrowLeft size={24}/></button>
    <section ref={sheet} className={'sheet' + (open ? ' open' : '')} aria-label="Trip">
      <button className="sheet-top" aria-expanded={open} onClick={() => setOpen(!open)}><span className="row wrapline" style={{ gap: '6px 12px' }}><b>{busName(t)}, {child.name.split(' ')[0]}</b><Fresh live={live} offline={offline} now={now}/></span><span className="sheet-big">{a.big}</span><span className="soft">{a.small}</span><ChevronUp className="chev" size={24} aria-hidden/><span className="sr">{open ? 'Hide stops' : 'Show stops'}</span></button>
      {!open && live.trip && live.trip.stops.length > 1 && <Progress trip={live.trip} mine={t.stop_key}/>}
      {open && live.trip && <div className="sheet-body"><RouteLine trip={live.trip} mine={t.stop_key}/></div>}
    </section></div>
}
/** The line of stops laid flat: how far the bus has come. */
const Progress = ({ trip, mine }: { trip: Trip; mine: string | null }) => { const n = trip.stops.length, done = trip.stops.reduce((k, s, i) => s.arrived_at || s.passed ? i : k, -1); return <div className="flat" role="img" aria-label={`${done + 1} of ${n} stops reached`}><i style={{ width: `${Math.max(0, done) / (n - 1) * 100}%` }}/>{trip.stops.map((s, i) => <span key={s.key} className={(i <= done ? 'done' : '') + (s.key === mine ? ' own' : '')} style={{ left: `${i / (n - 1) * 100}%` }}/>)}</div> }

function useList<T>(f: () => Promise<T>, key: string) {
  const [data, set] = useState<T | null>(null), [problem, setProblem] = useState(''), run = useRef(f); run.current = f
  const load = useCallback(() => { setProblem(''); run.current().then(set, e => setProblem(messageOf(e))) }, [])
  useEffect(() => { set(null); load() }, [key, load])
  return { data, problem, load }
}
function Trips({ token, home, child, pick }: { token: string; home: Home; child: Child | null; pick: (id: string) => void }) {
  const { data, problem, load } = useList(() => child?.transport ? api<{ stop_key: string | null; trips: Trip[] }>('parent_history', { student: child.id }, token) : Promise.resolve({ stop_key: null, trips: [] }), child?.id || '')
  const days = [...new Set(data?.trips.map(t => t.date))]
  return <><header className="field"><div className="wrap stack"><h1>Trips</h1><Children home={home} child={child} pick={pick}/></div></header><main className="main">
    {problem ? <><Problem>{problem}</Problem><button className="btn quiet" onClick={load}>Try again</button></> : !data ? <div className="skeleton" style={{ height: 220 }}/> : !data.trips.length ? <div className="empty"><RouteIcon size={34} aria-hidden/><h2>No trips yet</h2><p className="soft">Finished trips of the bus appear here for 60 days.</p></div>
      : days.map(d => <section key={d} className="stack-s"><h2>{dayName(data.trips.find(t => t.date === d)!.started_at, serverNow())}</h2>{data.trips.filter(t => t.date === d).map(t => { const own = t.stops.find(s => s.key === data.stop_key)
        return <details key={t.id} className="trip-row"><summary><span><b>{directionName(t.direction)}</b><br/><span className="soft num">{clock(t.started_at)} to {clock(t.ended_at)}</span></span><span className="num" style={{ textAlign: 'end' }}>{own ? own.arrived_at ? <>{clock(own.arrived_at)}<br/><span className="soft small">at your stop</span></> : <span className="soft small">Your stop was<br/>not recorded</span> : null}</span><ChevronRight size={20} aria-hidden/></summary><RouteLine trip={t} mine={data.stop_key}/></details> })}</section>)}
  </main></>
}
function Alerts({ token, home, reload }: { token: string; home: Home; reload: () => Promise<void> }) {
  const { data, problem, load } = useList(() => api<{ items: Notice[] }>('parent_inbox', { read: true }, token), ''), now = useNow(20_000)
  useEffect(() => { if (data) void reload() }, [data, reload])
  const names = (n: Notice) => home.children.length > 1 ? home.children.filter(c => n.students.includes(c.id)).map(c => c.name.split(' ')[0]).join(', ') : ''
  return <><header className="field"><div className="wrap"><h1>Alerts</h1></div></header><main className="main">
    {problem ? <><Problem>{problem}</Problem><button className="btn quiet" onClick={load}>Try again</button></> : !data ? <div className="skeleton" style={{ height: 220 }}/> : !data.items.length ? <div className="empty"><Bell size={34} aria-hidden/><h2>Nothing yet</h2><p className="soft">You hear here when the bus starts, comes near, arrives or runs late.</p></div>
      : <ul className="notices">{data.items.map(n => <li key={n.id} className={n.read ? '' : 'new'}><span className="mark" aria-hidden>{n.kind === 'delayed' ? '!' : <Bus size={19}/>}</span><div><b>{n.title}</b><p>{n.body}</p><p className="soft small num">{[names(n), Date.parse(n.at) > now - 3600_000 ? ago(n.at, now) : `${dayName(n.at, now)}, ${clock(n.at)}`].filter(Boolean).join(', ')}{!n.read && <span className="sr"> new</span>}</p></div></li>)}</ul>}
  </main></>
}
function Account({ token, home, out, reload }: { token: string; home: Home; out: () => void; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [pw, setPw] = useState(false), [ask, setAsk] = useState(false), [old, setOld] = useState(''), [fresh, setFresh] = useState(''), [pwProblem, setPwProblem] = useState(''), [saved, setSaved] = useState(false)
  const push = async () => { setBusy(true); setProblem(''); try { await switchPush(token, !home.push); await reload() } catch (e) { setProblem(messageOf(e)) } finally { setBusy(false) } }
  return <><header className="field"><div className="wrap stack"><h1>Account</h1><Crest school={home.school} sub={<span className="num">{home.phone.replace(/^\+91(\d{5})/, '+91 $1 ')}</span>}/></div></header><main className="main">
    <section className="stack"><h2>Notifications</h2>
      {pushWorks() ? <button className="switch" role="switch" aria-checked={home.push} disabled={busy} onClick={() => void push()}><span><b>On this phone</b><br/><span className="soft small">When the bus starts, is near your stop, arrives or runs late</span></span><i/></button>
        : <p className="soft">{isApple() && !isInstalled() ? 'On an iPhone, notifications work after you add this app to the Home Screen.' : 'This browser cannot show notifications. You still find every message under Alerts.'}</p>}<Problem>{problem}</Problem></section>
    <section className="stack"><h2>Appearance</h2><ThemeChoice/></section>
    <Install name="School bus"/>
    <section className="stack"><h2>Your children</h2><ul className="stack">{home.children.map(c => <li key={c.id} className="row"><Face child={c}/><span><b>{c.name}</b><br/><span className="soft small">{[classOf(c), c.transport ? busName(c.transport) : 'No school bus'].filter(Boolean).join(', ')}</span></span></li>)}</ul><p className="soft small">Children are linked by the mobile number in the admission records. If one is missing, please ask the school office.</p></section>
    <section className="stack-s">{saved && <p className="note good" role="status">Your password is changed. Other phones were signed out.</p>}<button className="btn quiet wide" onClick={() => { setSaved(false); setPwProblem(''); setOld(''); setFresh(''); setPw(true) }}>Change password</button><button className="btn stop wide" onClick={() => setAsk(true)}><LogOut size={20} aria-hidden/>Sign out</button></section>
    <Dialog open={pw} onClose={() => setPw(false)} label="Change password"><form className="stack" onSubmit={e => { e.preventDefault(); setBusy(true); setPwProblem(''); api('parent_password', { old, new: fresh }, token).then(() => { setPw(false); setSaved(true) }, x => setPwProblem(messageOf(x))).finally(() => setBusy(false)) }}><h2>Change password</h2><Password label="Present password" value={old} set={setOld}/><Password label="New password" value={fresh} set={setFresh} hint="At least 8 characters." fresh/><Problem>{pwProblem}</Problem><button className="btn wide" disabled={busy}>Save</button><button type="button" className="btn quiet wide" onClick={() => setPw(false)}>Cancel</button></form></Dialog>
    <Dialog open={ask} onClose={() => setAsk(false)} label="Sign out"><div className="stack"><h2>Sign out of this phone?</h2><p>You need your mobile number and password to come back.</p><button className="btn wide" onClick={() => { setAsk(false); out() }}>Sign out</button><button className="btn quiet wide" onClick={() => setAsk(false)}>Stay signed in</button></div></Dialog>
  </main></>
}
