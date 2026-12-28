import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowUp, Check, MapPin, Navigation, RotateCw, Route, TriangleAlert, X } from 'lucide-react'
import { atStop, clock, directionName, nextStop, type Trip, type TripStop } from '../shared/types'
import { Loading, serverNow } from '../shared/ui'
import type { State } from './DeviceApp'
import { ahead, mapsLink, MOST } from './maps'
import { metresText, stepAfter } from './road'
import type { Status } from './tracker'
import { useRoads } from './useRoads'

const BusMap = lazy(() => import('../shared/BusMap'))
const WORDS = { map: 'Map with this bus', yours: 'Next stop', school: 'School', bus: 'Bus', route: 'Whole route', show: 'Show on the map', closer: 'Closer', wider: 'Wider', streets: 'Streets', satellite: 'Satellite', hybrid: 'Satellite with names', kind: 'Map type', large: 'Large map', failed: 'The street map could not be loaded. The bus and the stops are still shown.', noPhoto: 'The satellite pictures could not be loaded. The street map is shown.' }
const KIND = { best: 'Recommended', short: 'Shortest', easy: 'Fewest turns' }
const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))} min`

/** The map alone on the screen: this bus, the road through the stops that are left, and the next turn. Without a trip the whole route of the next one. */
export default function DriveMap({ token, trip, state: { bus, route, place, next: plan }, s, say }: { token: string; trip: Trip | null; state: State; s: Status; say: ReactNode }) {
  const blank = { planned_at: null, arrived_at: null, departed_at: null, passed: false, eta: null, basis: null } as const, { fix } = s, [open, setOpen] = useState<'roads' | 'google' | null>(null)
  const direction = trip?.direction || plan?.direction || (new Date(serverNow()).getHours() < 12 ? 'morning' : 'evening')
  const { on, busy, problem, roads, road, way, left, pick, more } = useRoads(token, trip?.id || `${direction} ${new Date(serverNow()).toDateString()}`, direction, fix, s.online)
  const stops: TripStop[] = trip ? trip.stops : [...route.stops.map((x, i) => ({ key: String(i), name: x.name, lat: x.lat ?? null, lng: x.lng ?? null, ...blank })), ...(place ? [{ key: 'school', name: 'School', ...place, ...blank }] : [])]
  const at = trip && atStop(trip), next = trip && nextStop(trip), show = at || next, old = !fix || Date.now() - fix.at > 90_000, time = show && (show.arrived_at || show.eta || show.planned_at)
  const places = ahead(trip, route.stops.map(x => ({ lat: x.lat ?? null, lng: x.lng ?? null })), place, direction)
  const guide = !!trip && !!road && !!way && !left && !old, step = guide ? stepAfter(road, way.along) : null
  const others = useMemo(() => roads.filter(r => r.kind !== road?.kind).map(r => ({ key: r.kind, line: r.line })), [roads, road])
  const togo = road ? { metres: Math.max(0, road.from[road.from.length - 1] - (guide ? way.along : 0)), all: road.from[road.from.length - 1] || 1 } : null
  useEffect(() => { setOpen(null) }, [trip?.id])
  const turn = step ? <><i aria-hidden>{step.stop ? <MapPin size={36} strokeWidth={2.4}/> : step.round ? <RotateCw size={34} strokeWidth={2.6}/> : <ArrowUp size={40} strokeWidth={2.8} style={{ rotate: Math.round(step.angle) + 'deg' }}/>}</i><p><b className="num">{metresText(step.metres)}</b><span>{step.stop ? `Stop: ${(next || show)?.name || 'next stop'}` : step.text}</span></p></>
    : trip && road && left && !old ? <><i aria-hidden><Route size={32}/></i><p><b className="word">Off the route</b><span>{busy ? 'Finding another road' : s.online ? 'Another road is shown in a moment' : 'No internet. The first road stays on the map.'}</span></p></> : null
  return <div className={'drive-map' + (turn ? ' guided' : '')}><Suspense fallback={<Loading label="Opening the map"/>}>
    <BusMap position={fix && { lat: fix.lat, lng: fix.lng, speed: fix.speed, heading: fix.heading ?? null, at: new Date(fix.at).toISOString() }} stops={stops} path={road?.line || null} others={others} onPick={k => pick(k as keyof typeof KIND)} focus={step?.at} credit={road ? 'Powered by <a href="https://www.geoapify.com/">Geoapify</a>' : ''} mine={next?.key || null} stale={old} label={bus.number ? 'Bus ' + bus.number : 'This bus'} detail={!old && fix?.speed != null ? `${Math.round(fix.speed)} km/h` : ''} top={turn ? 130 : 78} words={WORDS}>
      {open === 'google' && places.length > 0 ? <section className="map-go"><div><h2>Open Google Maps</h2><button className="icon-btn" aria-label="Close" onClick={() => setOpen(null)}><X size={24} aria-hidden/></button></div>
        <a className="btn big wide" href={mapsLink(places, true)} target="_blank" rel="noreferrer" onClick={() => setOpen(null)}><Navigation size={22} aria-hidden/>{places.length > 1 ? trip ? 'All stops ahead' : 'The whole route' : 'Start'}</a>
        <a className="btn quiet wide" href={mapsLink(places.slice(0, 1), false)} target="_blank" rel="noreferrer" onClick={() => setOpen(null)}><Route size={22} aria-hidden/>{places.length > 1 ? trip ? 'Roads to the next stop' : 'Roads to the first stop' : 'Possible roads'}</a>
        {places.length > MOST && <p>Google Maps takes {MOST} stops at a time. Open it again here for the others.</p>}
        {trip && !(s.native && s.background) && <p className="warn"><TriangleAlert size={22} aria-hidden/><span>Parents do not see the bus move while Google Maps covers this app. Come back here after looking.</span></p>}</section>
      : open === 'roads' && road ? <section className="map-roads"><div><h2>Possible roads</h2><button className="icon-btn" aria-label="Close" onClick={() => setOpen(null)}><X size={24} aria-hidden/></button></div>
        <ul role="radiogroup" aria-label="Possible roads">{roads.map(r => <li key={r.kind}><button role="radio" aria-checked={r.kind === road.kind} onClick={() => pick(r.kind)}><i aria-hidden>{r.kind === road.kind && <Check size={18} strokeWidth={4}/>}</i><b>{KIND[r.kind]}</b><span className="num">{minutes(r.seconds)}, {metresText(r.metres)}</span></button></li>)}</ul>
        {roads.length < 2 && <button className="btn quiet" disabled={busy || !s.online} onClick={more}>{busy && <span className="spin"/>}Look for other roads</button>}
        {places.length > 0 && <button className="btn quiet" onClick={() => setOpen('google')}><Navigation size={21} aria-hidden/>Open Google Maps</button>}
        <p>Times without traffic. Closed roads and low bridges can be missing, so follow the road signs.</p></section>
      : <section className="map-next"><p>{at ? 'Now at' : next ? 'Next stop' : trip ? directionName(trip.direction) : 'No trip is running'}</p><div><h2>{show ? show.name : trip ? trip.stops.length ? 'All stops reached' : 'Trip is running' : plan ? directionName(plan.direction) : 'Ready to start'}</h2>{(time || (!trip && plan)) && <b className="num">{clock(time || plan!.at)}</b>}</div>
        {on && road && togo ? <button className="map-road" onClick={() => setOpen('roads')}><Route size={22} aria-hidden/><span className="num">{metresText(togo.metres)}, {minutes(road.seconds * togo.metres / togo.all)} by road</span><b>{roads.length > 1 ? `${roads.length} roads` : 'Roads'}</b></button>
          : <>{on && (busy || problem) && <p className="map-road wait">{busy ? <span className="spin"/> : <Route size={22} aria-hidden/>}<span>{busy ? 'Finding the road' : 'The road could not be loaded. It is tried again.'}</span></p>}
            {places.length > 0 && !(on && busy) && <button className="btn wide" onClick={() => setOpen('google')}><Navigation size={21} aria-hidden/>Show me the way</button>}</>}</section>}
    </BusMap><div className="map-top">{turn && <section className={'map-turn' + (left ? ' off' : '')} aria-live="polite">{turn}</section>}{say}</div></Suspense></div>
}
