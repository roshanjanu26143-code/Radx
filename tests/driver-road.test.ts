// The road for the bus driver: the answer of the routing service, the place on the road, the next turn.  npm run test:road
import { bend, measure, metresText, stepAfter, wayOn } from '../src/transport2/device/road'
import { ahead, roadOf, roads, sameRoad, type Road } from '../supabase/functions/_shared/transport/road'

let bad = 0
const ok = (v: boolean, what: string) => { if (!v) { bad++; console.log('FAIL', what) } }
// 1 km east, right turn, 500 m south to stop A; then 500 m north again, left turn, 1 km west to B. The way back uses the same road.
const lat = 12.78, lng = 78.70, dy = 1 / 111195, dx = dy / Math.cos(lat * Math.PI / 180), at = (e: number, n: number) => [lng + e * dx, lat + n * dy]
const step = (from_index: number, type: string, text: string) => ({ from_index, to_index: from_index + 1, distance: 1, time: 1, instruction: { type, text, streets: ['Main Road'] } })
const answer = { type: 'FeatureCollection', features: [{ geometry: { type: 'MultiLineString', coordinates: [[at(0, 0), at(990, 0), at(1000, 0), at(1000, -500)], [at(1000, -500), at(1000, 0), at(0, 0)]] }, properties: { distance: 3000, time: 400, legs: [
  { steps: [step(0, 'StartAt', 'Drive east.'), step(2, 'Right', 'Turn right onto Main Road.'), step(3, 'DestinationReached', 'You have arrived.')] }, { steps: [step(0, 'StartAt', 'Drive north.'), step(1, 'Left', 'Turn left.'), step(2, 'DestinationReached', 'Arrived.')] }] } }] }
const road = roadOf('best', answer)!, m = measure(road), spot = (e: number, n: number): [number, number] => { const [x, y] = at(e, n); return [y, x] }
ok(road.line.length === 7 && road.legs.join() === '3,6' && road.turns.length === 2, 'lines are joined, starts and ends are not turns')
ok(road.turns[0].at === 2 && road.turns[1].at === 5 && road.turns[0].street === 'Main Road', 'every turn knows its point')
ok(Math.abs(m.from[6] - 3000) < 5, 'the length is right: ' + m.from[6])
ok(Math.abs(bend(m, 2) - 90) < 2 && Math.abs(bend(m, 5) + 90) < 2, `right is positive, left is negative: ${bend(m, 2)} ${bend(m, 5)}`)
for (const x of [null, {}, { features: [] }, { features: [{ geometry: { type: 'MultiLineString', coordinates: [[[1, 'a']]] }, properties: { distance: 1, time: 1, legs: [{}] } }] }]) ok(roadOf('best', x) === null, 'an unusable answer is no road')

const a = wayOn(m, spot(600, 5), null); ok(Math.abs(a.off - 5) < 1 && Math.abs(a.along - 600) < 2, 'the place on the road')
ok(Math.abs(wayOn(m, spot(600, 0), 2300).along - 2400) < 2, 'on the way back the same road is read as the way back'); ok(wayOn(m, spot(600, 200), 590).off > 190, 'a bus beside the road is noticed')
const s1 = stepAfter(m, 600)!; ok(!s1.stop && Math.abs(s1.metres - 400) < 3 && s1.text.startsWith('Turn right'), 'first the turn'); const s2 = stepAfter(m, 1100)!; ok(s2.stop && Math.abs(s2.metres - 400) < 3, 'then the stop'); ok(stepAfter(m, 2999) === null, 'at the end nothing follows')
ok(metresText(4) === '10 m' && metresText(944) === '940 m' && metresText(1240) === '1.2 km' && metresText(12400) === '12 km', 'distances are easy to read')

const moved = (n: number): Road => ({ ...road, line: road.line.map(([y, x]) => [y + n * dy, x]) }); ok(sameRoad(road, moved(5)) && !sameRoad(road, moved(150)) && !sameRoad(road, { ...road, metres: 4000 }), 'only a really different road is another road')
const S = (x: object) => ({ lat: 1, lng: 1, ...x }), trip = { trip: { stops: [S({ lat: 1, arrived_at: 'x' }), S({ lat: 2 }), S({ lat: 3, passed: true }), S({ lat: 4 }), S({ lat: null }), S({ lat: 5 })] } }
ok(ahead(trip, '').map(p => p.lat).join() === '4,5', 'only stops that are still ahead, without those that have no place')
const plan = { route: { stops: [S({ lat: 1 }), S({ lat: 2 })] }, place: { lat: 9, lng: 9 } }; ok(ahead(plan, 'morning').map(p => p.lat).join() === '1,2,9' && ahead(plan, 'evening').map(p => p.lat).join() === '9,2,1', 'without a trip the whole route, to school or from school')

const urls: string[] = [], real = globalThis.fetch
globalThis.fetch = (async (u: string) => { urls.push(String(u)); return String(u).includes('type=short') ? new Response('no', { status: 500 }) : Response.json(answer) }) as typeof fetch
const got = await roads('KEY', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], true); ok(got.length === 1 && urls.length === 3 && urls.every(u => u.includes('mode=bus') && decodeURIComponent(u).includes('waypoints=1.00000,2.00000|3.00000,4.00000')), 'three questions for a bus, equal roads and failures are left out')
globalThis.fetch = (async () => new Response('no', { status: 401 })) as typeof fetch; ok(await roads('KEY', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], false).then(() => false, e => !String(e).includes('KEY')), 'a refusal is an error without the key in it'); globalThis.fetch = real
if (bad) process.exit(1)
console.log('driver road: all good')
