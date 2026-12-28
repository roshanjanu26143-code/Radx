// The Google Maps links for the bus driver.  npm run test:maps
import { ahead, mapsLink, MOST } from '../src/transport2/device/maps'
import type { TripStop } from '../src/transport2/shared/types'

let bad = 0
const ok = (v: boolean, what: string) => { if (!v) { bad++; console.log('FAIL', what) } }
const at = (lat: number | null) => ({ lat, lng: lat && lat + 1 }), stop = (lat: number | null, x: Partial<TripStop> = {}) => ({ ...at(lat), arrived_at: null, passed: false, ...x }) as TripStop, lats = (l: { lat: number | null }[]) => l.map(x => x.lat).join()
ok(lats(ahead({ stops: [stop(1, { arrived_at: 'x' }), stop(2), stop(3, { passed: true }), stop(4), stop(null), stop(5)] }, [], null, 'morning')) === '4,5', 'only stops ahead that have a place')
ok(lats(ahead(null, [at(1), at(2)], at(9), 'morning')) === '1,2,9' && lats(ahead(null, [at(1), at(2)], at(9), 'evening')) === '9,2,1' && lats(ahead(null, [at(1)], null, 'evening')) === '1', 'without a trip the route to school, or from school')
const many = new URL(mapsLink(Array.from({ length: 14 }, (_, i) => at(i + 1)), true)); ok(MOST === 10 && many.searchParams.get('waypoints')!.split('|').length === 9 && many.searchParams.get('destination') === '10.000000,11.000000', 'never more places than Google Maps takes')
const one = new URL(mapsLink([at(5)], false)); ok(!one.searchParams.has('waypoints') && !one.searchParams.has('dir_action') && !one.searchParams.has('origin') && one.searchParams.get('travelmode') === 'driving', 'one place: possible roads from here')
if (bad) process.exit(1)
console.log('bus maps: all good')
