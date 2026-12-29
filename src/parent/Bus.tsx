import { lazy, Suspense, useState } from 'react'
import { BusFront, Check, MapPin, Phone, Satellite, UserRound, Volume2 } from 'lucide-react'
import type { TripStop } from '../transport2/shared/types'
import { useNow } from '../transport2/shared/ui'
import { busIn } from '../../supabase/functions/_shared/parent/messages.ts'
import { useAsk, useBus, type BusView, type Child, type Home, type Person, type Said, type Stage } from './data'
import { ago, clock, languageNow, metres, planned, t, when } from './i18n'
import { Children, Head, Stale, to, Wait } from './parts'
import { keepVoice, sentence, tell, voiceLanguage, voiceWorks } from './voice'
import { clipsFor } from './clip-rules'
import { allowClips } from './clips'

const BusMap = lazy(() => import('../transport2/shared/BusMap'))
const ORDER: Stage[] = ['scheduled', 'started', 'on_route', 'approaching', 'reached', 'completed']
/** The same limit as on the server: an older position is never treated as the present place of the bus. */
const FRESH = 180_000

/** The stops in the order of this trip. Without a trip nothing is marked as reached. */
function stopsOf(b: BusView): TripStop[] {
  if (b.trip) return b.trip.stops
  const blank = { planned_at: null, arrived_at: null, departed_at: null, passed: false, eta: null, basis: null } as const
  const school: TripStop[] = b.place ? [{ key: 'school', name: t('School'), ...b.place, ...blank }] : [], stops = b.stops.map(s => ({ key: s.key, name: s.name, lat: s.lat, lng: s.lng, ...blank }))
  return b.direction === 'evening' ? [...school, ...stops.reverse()] : [...stops, ...school]
}

export default function Bus({ home, child, choose }: { home: Home; child: Child; choose: (id: string) => void }) {
  const { data, problem, offline, load } = useBus(child.id), kids = <Children list={home.children} value={child.id} onChange={choose}/>
  if (!data) return <><Head title={t('Bus')}/>{kids}<Wait problem={problem} offline={offline} retry={load} shape="map"/></>
  if (!data.on || !data.bus) return <><Head title={t('Bus')}/>{kids}<div className="empty enter"><BusFront size={34} aria-hidden/><b>{data.on ? t('No school bus for {name}', { name: child.name }) : t('Bus tracking is not available')}</b><p>{data.on ? t('The school has not assigned a bus. Please ask the school office if this is not right.') : t('Your school does not use live bus tracking at the moment.')}</p></div></>
  return <View key={child.id} b={data} kids={kids} offline={offline} home={home} child={child}/>
}

/** What is true about the bus right now, in one sentence, with the minutes to the own stop when they are known. Home and Bus say the same. */
export function says(b: BusView, now: number, offline: boolean) {
  const mine = stopsOf(b).find(s => s.key === b.stop_key) || null, trip = b.trip, evening = b.direction === 'evening', stage = b.stage
  const seen = b.position?.at || null, live = !!trip && !!seen && !trip.gps_lost && now - Date.parse(seen) < FRESH && !offline, reached = !!mine && (!!mine.arrived_at || mine.passed), eta = live && !reached ? mine?.eta || null : null
  const said: Record<Stage, string> = { scheduled: evening ? t('Evening trip') : t('Morning trip'), started: t('The bus has started'), on_route: t('The bus is on the way'), approaching: t('The bus is near your stop'), reached: mine?.passed && !mine.arrived_at ? t('The bus has passed your stop') : t('The bus reached your stop'), completed: b.last?.direction === 'morning' && b.last.end_reason === 'arrived' ? t('The bus reached school') : t('The trip has ended') }
  const title = stage ? said[stage] : t('No trip is planned')
  const line = stage === 'scheduled' ? (b.next ? t('Next trip: {when}', { when: when(b.next.at, now) }) : '') : stage === 'completed' && b.last?.ended_at ? when(b.last.ended_at, now) : stage === 'reached' && mine?.arrived_at ? t('At {time}. The trip goes on to {place}.', { time: clock(mine.arrived_at), place: evening ? t('the next stops') : t('school') }) : trip ? (evening ? t('Evening trip, from school') : t('Morning trip, to school')) : t('The school has not planned a trip for this bus yet.')
  return { mine, seen, live, reached, eta, title, line, away: live && !reached && b.distance ? metres(b.distance.metres) : '', minutes: eta ? Math.max(1, Math.round((Date.parse(eta) - now) / 60_000)) : null }
}

function View({ b, kids, offline, home, child }: { b: BusView; kids: React.ReactNode; offline: boolean; home: Home; child: Child }) {
  const now = useNow(5000), stops = stopsOf(b), trip = b.trip, evening = b.direction === 'evening', bus = busIn(languageNow(), b.bus!.name), stage = b.stage
  const { mine, seen, live, reached, eta, title, line, minutes, away } = says(b, now, offline), next = trip ? stops.find(s => !s.arrived_at && !s.passed) : undefined
  // where the bus is driving to, when that is not the own stop
  const on = live && next?.eta && next.key !== b.stop_key ? { name: next.key === 'school' ? t('School') : next.name, n: Math.max(1, Math.round((Date.parse(next.eta) - now) / 60_000)), time: clock(next.eta) } : null
  // the map has the whole screen first; the details take its lower part when the parent asks for them
  const [large, setLarge] = useState(true), resize = (v: boolean) => { setLarge(v); scrollTo(0, 0) }
  const words = { streets: t('Streets'), satellite: t('Satellite'), hybrid: t('Satellite with names'), kind: t('Map type'), large: t('Large map'), noPhoto: t('The satellite pictures could not be loaded. The street map is shown.'), map: t('Map with the bus'), yours: t('Your stop'), school: t('School'), bus: t('Bus'), route: t('Whole route'), show: t('Show on the map'), closer: t('Closer'), wider: t('Wider'), failed: t('The street map could not be loaded. The bus and the stops are still shown.') }
  return <><h1 className="sr">{t('Bus')}</h1><div className={'bus-map' + (large ? ' large' : '')}><Suspense fallback={<div className="bones map"><i/></div>}><BusMap position={b.position} stops={stops} path={b.road || null} mine={b.stop_key} stale={!live} label={bus} detail={live ? minutes ? t('{n} min', { n: minutes }) : away : seen ? when(seen, now) : ''} words={words} top={96} large={large} setLarge={resize}>
      {large && <section className="map-now"><div aria-live="polite"><h2>{title}</h2><p>{minutes && !reached ? <><b className="num">{t('{n} min', { n: minutes })}</b> {t('about {time}', { time: clock(eta!) })}</> : trip && !live ? seen ? t('Last update: {when}', { when: when(seen, now) }) : t('Waiting for the first GPS position') : line}</p>{on && <p className="next-stop">{t('Next stop: {name}, {n} min', { name: on.name, n: on.n })}</p>}</div><button className="btn" onClick={() => resize(false)}>{t('Details')}</button></section>}</BusMap></Suspense><div className="bus-kids">{kids}</div></div>
    {!large && <div className="bus-sheet enter"><Stale on={offline}/>
      <section className={'card now-card' + (live ? ' live' : '')}><div aria-live="polite"><h2 className="now-title">{title}</h2><p>{line}</p></div>
        {trip && !reached && <div className="now-cells">{eta && <span className="now-min"><small>{t('At your stop')}</small><b className="num">{t('{n} min', { n: minutes! })}</b><small>{t('about {time}', { time: clock(eta) })}</small></span>}
          {live && b.distance && <span className={eta ? '' : 'now-min'}><small>{t('Distance')}</small><b className="num">{metres(b.distance.metres)}</b><small>{b.distance.basis === 'road' ? t('along the road') : t('in a straight line')}</small></span>}
          {!eta && <span><small>{t('At your stop')}: {t('no estimate yet')}</small></span>}
          {on && <span><small>{t('Next stop')}</small><b className="next-name">{on.name}</b><small className="num">{t('{n} min', { n: on.n })}, {t('about {time}', { time: on.time })}</small></span>}</div>}
        {stage && <Timeline b={b} stage={stage} mine={mine}/>}
        {trip && <p className={'gps ' + (live ? 'good' : 'bad')}><Satellite size={20} aria-hidden/><span>{live ? <>{t('GPS connected')}<small>{t('Updated {ago}', { ago: ago(seen!, now) })}</small></> : <>{seen ? t('Location temporarily unavailable') : t('Waiting for the first GPS position')}{seen && <small>{t('Last update: {when}', { when: when(seen, now) })}</small>}</>}</span></p>}
        {trip && (trip.delay_minutes ?? 0) >= 5 && live && <p className="note warn">{t('About {n} minutes behind the timetable.', { n: trip.delay_minutes! })}</p>}</section>
      <section className="card"><div className="pad-head plate-row"><h2>{t('Bus and crew')}</h2><span className="plate">{b.bus!.registration}</span></div>
        <ul className="list"><Crew role={t('Driver')} who={b.driver}/><Crew role={t('Cleaner')} who={b.cleaner}/></ul>
        <dl className="facts">{([[t('Bus'), b.bus!.number], [t('Route'), b.bus!.route], [t('Your stop'), b.stops.find(s => s.key === b.stop_key)?.name || t('Not set by the school')], [t('Pickup, by timetable'), time(b, 'pickup')], [t('Drop-off, by timetable'), time(b, 'drop')]] as [string, string | null][]).filter(f => f[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      <section className="card pad"><h2>{t('Stops')}</h2><ol className="stops">{stops.map(s => { const done = !!s.arrived_at || s.passed, plan = b.stops.find(x => x.key === s.key)?.[evening ? 'drop' : 'pickup']; return <li key={s.key} className={(done ? 'done' : s === next ? 'next' : '') + (s.key === b.stop_key ? ' mine' : '')}><i aria-hidden>{done ? <Check size={14} strokeWidth={4}/> : s === next && <BusFront size={16} strokeWidth={2.6}/>}</i><span><b>{s.key === 'school' ? t('School') : s.name}</b>{s.key === b.stop_key && <em>{t('Your stop')}</em>}</span><time className="num">{s.arrived_at ? clock(s.arrived_at) : s.passed ? t('not recorded') : live && s.eta ? t('about {time}', { time: clock(s.eta) }) : s.planned_at ? clock(s.planned_at) : plan ? planned(plan) : ''}<span className="sr">{done ? t('completed') : t('upcoming')}</span></time></li> })}</ol>
        <p className="soft small"><MapPin size={16} aria-hidden/> {t('A stop counts as reached when the bus is within {n} m of it.', { n: b.radius })}</p></section>
      <Announced home={home} child={child} now={now}/></div>}</>
}
/** What was announced about the bus of this child in the last 30 days, word for word, and to be heard again. */
function Announced({ home, child, now }: { home: Home; child: Child; now: number }) {
  const { data, problem } = useAsk<Said>('portal_said', { student: child.id }, 60_000), [all, setAll] = useState(false), l = languageNow(), items = data?.items ?? [], texts = data?.language === l ? data.texts : {}
  const again = (e: Said['items'][number]) => { allowClips(); if (data) keepVoice(data); void voiceLanguage(l).then(v => { const at = Date.parse(e.at), text = v && sentence(e, texts, v, at, home); if (text) void tell(text, v, clipsFor(e.kind, e.data, at)) }) }
  return <section className="card"><div className="pad-head section-head"><h2>{t('Bus announcements')}</h2>{voiceWorks() && !home.notify.voice && <a className="link" href={to('account')}>{t('Turn the voice on')}</a>}</div>
    {!data ? <p className="pad soft">{problem ? t(problem) : t('Loading')}</p> : !items.length ? <p className="pad soft">{t('Announcements about this bus are kept here for 30 days.')}</p> : <ul className="list">{items.slice(0, all ? 80 : 5).map(e => { const text = sentence(e, texts, l, Date.parse(e.at), home); return text && <li key={e.id} className="line-row said"><span><b>{text}</b><small>{when(e.at, now)}</small></span>{voiceWorks() && <button className="round" aria-label={t('Play again')} onClick={() => again(e)}><Volume2 size={20}/></button>}</li> })}</ul>}
    {!all && items.length > 5 && <button className="link wide-link" onClick={() => setAll(true)}>{t('See all')}</button>}</section>
}
const time = (b: BusView, k: 'pickup' | 'drop') => { const v = b.stops.find(s => s.key === b.stop_key)?.[k]; return v ? planned(v) : null }

function Timeline({ b, stage, mine }: { b: BusView; stage: Stage; mine: TripStop | null }) {
  const trip = b.trip || (stage === 'completed' ? b.last : null), own = trip?.stops.find(s => s.key === mine?.key), at = ORDER.indexOf(stage)
  const steps: [Stage, string, string | null | undefined][] = [['scheduled', t('Scheduled'), !trip && b.next ? b.next.at : null], ['started', t('Trip started'), trip?.started_at], ['on_route', t('On route'), null], ...(b.stop_key ? [['approaching', t('Approaching your stop'), null], ['reached', b.direction === 'evening' ? t('Reached the drop-off stop') : t('Reached the pickup stop'), own?.arrived_at]] as [Stage, string, string | null][] : []), ['completed', t('Journey completed'), stage === 'completed' ? trip?.ended_at : null]]
  // a finished trip that never recorded this stop does not get a tick there
  const done = (k: Stage) => k === 'reached' || k === 'approaching' ? !!own?.arrived_at || (stage !== 'completed' && ORDER.indexOf(k) < at) : ORDER.indexOf(k) < at || (k === 'completed' && stage === k)
  const now0 = steps.find(([k]) => k === stage), time0 = now0?.[2]
  return <div className="timeline"><ol aria-label={t('Trip status')}>{steps.map(([k, label, when0]) => { const d = done(k), here = k === stage && stage !== 'completed'; return <li key={k} className={here ? 'here' : d ? 'done' : ''} aria-current={here ? 'step' : undefined}><span className="sr">{label} {when0 ? clock(when0) : ''}</span></li> })}</ol>
    <p aria-hidden><span>{trip?.started_at && stage !== 'started' ? `${t('Trip started')} ${clock(trip.started_at)}` : ''}</span><b>{now0?.[1]}{time0 && stage !== 'scheduled' ? ' ' + clock(time0) : ''}</b></p></div>
}
const Crew = ({ role, who }: { role: string; who: Person }) => <li className="line-row"><span className="notice-mark" aria-hidden><UserRound size={20}/></span><span><small>{role}</small><b>{who ? who.name : t('Not assigned')}</b>{who && !who.phone && <small>{t('The school has not shared a number.')}</small>}</span>{who?.phone && <a className="btn call" href={'tel:' + who.phone.replace(/[^\d+]/g, '')} aria-label={t('Call {name}', { name: who.name })}><Phone size={20} aria-hidden/>{t('Call')}</a>}</li>
