// Invented buses for the demo view. They are never saved, never mixed with real buses and always shown under a demo notice.
import type { Fleet, FleetBus, Point, Route } from './shared'

const CENTRE = [12.9716, 77.5946]
const ring = (k: number, turn: number): [number, number] => [CENTRE[0] + Math.sin(turn) * .018 * (1 + k * .5), CENTRE[1] + Math.cos(turn) * .024 * (1 + k * .5)]
const routes: Route[] = [0, 1, 2].map(k => ({ id: 'demo-r' + k, name: 'Demo route ' + (k + 1), start: 'Demo start', end: 'Demo school', stops: [0, 1, 2, 3, 4].map(i => { const [lat, lng] = ring(k, i * 1.25); return { id: 'demo-s' + k + i, name: 'Demo stop ' + (i + 1), order: i + 1, pickup: null, drop: null, lat, lng } }) }))
const LAP = 600_000
const turn = (k: number, t: number) => (t % LAP) / LAP * Math.PI * 2 + k
export function demoFleet(now: number): Fleet {
  return { routes, buses: [0, 1, 2].map((k): FleetBus => { const offline = k === 2, t = offline ? now - 42 * 60_000 : now, [lat, lng] = ring(k, turn(k, t)); return { id: 'demo-b' + k, number: 'DEMO ' + (k + 1), status: 'active', capacity: 40, route_id: 'demo-r' + k, students: 0, driver: { name: 'Demo driver ' + (k + 1), phone: '' }, cleaner: { name: 'Demo cleaner ' + (k + 1), phone: '' }, device: { provider: 'Demo', model: null, status: 'active', last_seen_at: new Date(t).toISOString(), last_error: null, last_error_at: null }, position: { lat, lng, speed: offline ? 0 : 32, heading: null, at: new Date(t).toISOString(), received_at: new Date(t).toISOString() } } }) }
}
export function demoTrack(id: string, now: number): Point[] {
  const k = Number(id.slice(-1)), end = k === 2 ? now - 42 * 60_000 : now
  return Array.from({ length: 40 }, (_, i) => { const t = end - (39 - i) * 10_000, [lat, lng] = ring(k, turn(k, t)); return [lat, lng, 32, new Date(t).toISOString()] })
}
