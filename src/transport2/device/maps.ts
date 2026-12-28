import type { Direction, TripStop } from '../shared/types'

// Links that open Google Maps with the way of the bus: https://developers.google.com/maps/documentation/urls/get-started
// They need no key. The start is left out, so Google Maps starts from the place of the phone.

type Spot = { lat: number | null; lng: number | null }
const text = (s: Spot) => `${s.lat!.toFixed(6)},${s.lng!.toFixed(6)}`
/** Google Maps takes nine places between the start and the end; the stops after them follow when the link is opened again on the way. */
export const MOST = 10

/** The stops that are still ahead and have a place on the map. Without a trip all stops, in the order of that direction, with the school at the end or the start. */
export function ahead(trip: { stops: TripStop[] } | null, route: Spot[], school: Spot | null | undefined, direction: Direction): Spot[] {
  const placed = (s: Spot | null | undefined): s is Spot => !!s && s.lat !== null && s.lat !== undefined && s.lng !== null && s.lng !== undefined
  if (trip) { const last = trip.stops.reduce((k, s, i) => s.arrived_at || s.passed ? i : k, -1); return trip.stops.slice(last + 1).filter(placed) }
  return (direction === 'evening' ? [school, ...[...route].reverse()] : [...route, school]).filter(placed)
}
/** With `go` the guidance starts at once. Without it Google Maps first shows the way and, for a single place, the other possible roads. */
export function mapsLink(places: Spot[], go: boolean) {
  const way = places.slice(0, MOST), q = new URLSearchParams({ api: '1', travelmode: 'driving', destination: text(way[way.length - 1]) })
  if (way.length > 1) q.set('waypoints', way.slice(0, -1).map(text).join('|'))
  if (go) q.set('dir_action', 'navigate')
  return 'https://www.google.com/maps/dir/?' + q
}
