export type School = { id: string; name: string; city: string | null; logo: string | null }
export type Direction = 'morning' | 'evening'
export type TripStop = { key: string; name: string; lat: number | null; lng: number | null; planned_at: string | null; arrived_at: string | null; departed_at: string | null; passed: boolean; eta: string | null; basis: 'history' | 'speed' | null }
export type Trip = { id: string; direction: Direction; date: string; status: 'running' | 'completed'; route: string | null; started_at: string; ended_at: string | null; end_reason: string | null; delay_minutes: number | null; gps_lost: boolean; deviating: boolean; stops: TripStop[] }
export type NextTrip = { direction: Direction; at: string; end_at: string } | null
export type Position = { lat: number; lng: number; speed: number | null; heading: number | null; at: string }

const zone = 'Asia/Kolkata'
export const clock = (t: string | null | undefined) => t ? new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: zone }) : ''
const dayKey = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: zone })
export function dayName(t: string, now = Date.now()) {
  const k = dayKey(Date.parse(t))
  if (k === dayKey(now)) return 'Today'
  if (k === dayKey(now + 86400_000)) return 'Tomorrow'
  if (k === dayKey(now - 86400_000)) return 'Yesterday'
  return new Date(t).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: zone })
}
/** inside a sentence: "today", but "Monday, 4 Jan" */
export const dayIn = (t: string, now?: number) => dayName(t, now).replace(/^(Today|Tomorrow|Yesterday)$/, d => d.toLowerCase())
export function ago(t: string | null | undefined, now: number) {
  if (!t) return 'never'
  const s = Math.max(0, Math.round((now - Date.parse(t)) / 1000))
  return s < 10 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : dayName(t, now)
}
/** "07:30:00" from the timetable of a route */
export const planTime = (t: string | null | undefined) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` }
export const minutesTo = (t: string, now: number) => Math.max(0, Math.round((Date.parse(t) - now) / 60_000))
export const directionName = (d: Direction) => d === 'morning' ? 'Morning trip' : 'Evening trip'
/** The stop the bus is driving to: the first one after the last reached stop. */
export const nextStop = (trip: Trip) => trip.stops.find(s => !s.arrived_at && !s.passed) || null
export const atStop = (trip: Trip) => trip.stops.find(s => s.arrived_at && !s.departed_at && !trip.stops.some(o => o.arrived_at && o.arrived_at > s.arrived_at!)) || null
