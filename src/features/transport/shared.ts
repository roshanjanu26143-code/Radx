import { supabase } from '../../lib/supabase'
import type { Badge } from '../common/DetailView'

export type Stop = { id: string; name: string; order: number; pickup: string | null; drop: string | null; lat: number | null; lng: number | null }
export type Route = { id: string; name: string; start: string; end: string; stops: Stop[] }
export type Contact = { name: string; phone: string } | null
export type FleetBus = {
  id: string; number: string; status: string; capacity: number; route_id: string | null; students: number; driver: Contact; cleaner: Contact
  device: { provider: string; model: string | null; status: string; last_seen_at: string | null; last_error: string | null; last_error_at: string | null } | null
  position: { lat: number; lng: number; speed: number | null; heading: number | null; at: string; received_at: string } | null
}
export type Fleet = { now?: string; buses: FleetBus[]; routes: Route[] }
/** latitude, longitude, km/h, time */
export type Point = [number, number, number | null, string]

export async function loadFleet(schoolId: string): Promise<Fleet> {
  const { data, error } = await supabase.rpc('get_fleet_status', { p_school_id: schoolId })
  if (error) throw new Error(error.message)
  return data as Fleet
}
export async function loadTrack(schoolId: string, busId: string, from: Date, to: Date): Promise<Point[]> {
  const { data, error } = await supabase.rpc('get_bus_track', { p_school_id: schoolId, p_bus_id: busId, p_from: from.toISOString(), p_to: to.toISOString() })
  if (error) throw new Error(error.message)
  return data as Point[]
}

export const LIVE_MINUTES = 5
export type State = 'moving' | 'stopped' | 'offline' | 'waiting' | 'off' | 'none'
export const STATES: Record<State, { label: string; tone: Parameters<typeof Badge>[0]['tone']; colour: string }> = {
  moving: { label: 'Live, moving', tone: 'green', colour: '#15803d' }, stopped: { label: 'Live, standing', tone: 'blue', colour: '#1d4ed8' }, offline: { label: 'Offline', tone: 'red', colour: '#6b7280' },
  waiting: { label: 'Waiting for first signal', tone: 'amber', colour: '#6b7280' }, off: { label: 'Tracker switched off', tone: 'grey', colour: '#6b7280' }, none: { label: 'No tracker', tone: 'grey', colour: '#6b7280' },
}
/** Live only when the tracker itself reported a position in the last five minutes. */
export function stateOf(bus: FleetBus, now: number): State {
  if (!bus.device) return 'none'
  if (bus.device.status === 'inactive') return 'off'
  if (!bus.position) return 'waiting'
  if (now - Date.parse(bus.position.at) > LIVE_MINUTES * 60_000) return 'offline'
  return (bus.position.speed ?? 0) > 3 ? 'moving' : 'stopped'
}
/** The last thing the tracker sent was refused. */
export const errorOf = (bus: FleetBus) => { const d = bus.device; return d?.last_error && d.last_error_at && (!d.last_seen_at || d.last_error_at > d.last_seen_at) ? d.last_error : '' }
export const ago = (at: string | null | undefined, now: number) => { if (!at) return 'Never'; const s = Math.max(0, (now - Date.parse(at)) / 1000); return s < 60 ? 'Just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : new Date(at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) }
export const at = (t: string) => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' })
export const timeOf = (t: string) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

/** Metres between two places. */
export function metres(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = Math.PI / 180, x = Math.sin((bLat - aLat) * r / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin((bLng - aLng) * r / 2) ** 2
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(x)))
}
export const distance = (m: number) => m < 950 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1) + ' km'
/** Length of a track. Standing still makes GPS wander, so steps under 15 metres do not count. */
export function trackLength(points: Point[]) { let sum = 0, last = points[0]; for (const p of points) { const d = metres(last[0], last[1], p[0], p[1]); if (d >= 15) { sum += d; last = p } } return sum }

export type Progress = { stop: Stop; reached: string | null }[]
/** A stop counts as reached when the bus reported a position within 200 metres of it. */
export const progressOf = (route: Route | undefined, points: Point[]): Progress => (route?.stops || []).map(stop => ({ stop, reached: stop.lat === null || stop.lng === null ? null : points.find(p => metres(p[0], p[1], stop.lat!, stop.lng!) <= 200)?.[3] || null }))
