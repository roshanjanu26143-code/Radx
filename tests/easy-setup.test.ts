// Easy setup: rooms per floor, benches now or later, pending work and seating the class on its benches.
// Run with `npm run test:setup`.
import assert from 'node:assert/strict'
import {allotRoom, classPlan, fillSeats, sectionList} from '../src/features/school-design/classAllotment'
import {generateBoundary} from '../src/features/school-design/campus'
import {newDesign} from '../src/features/school-design/defaults'
import {entranceOf} from '../src/features/school-design/footprint'
import {allotWaiting, pendingWork, roomsOnFloor, roomStatus, setBenches, setRoomCount, setupBuilding, setupFloor} from '../src/features/school-design/setup'
import type {BuildingShape} from '../src/features/school-design/types'
import {validateDesign} from '../src/features/school-design/validation'

let n = 0, failed = 0
const test = (name: string, fn: () => void) => { try { fn(); n++; console.log('ok', name) } catch (e) { failed++; console.log('FAILED', name, '\n  ', String((e as Error).stack).split('\n').slice(0, 6).join('\n   ')) } }
const school = (floors = 2, shape: BuildingShape = 'rect') => { const d = newDesign('T'), r = setupBuilding(d, {shape, floors}); assert.notEqual(typeof r, 'string'); return {d, b: d.buildings[0]} }
const clean = (d: ReturnType<typeof newDesign>) => assert.deepEqual(validateDesign(d).filter(w => w.level !== 'info').map(w => w.message), [])
const kids = (standard: string, count: number) => Array.from({length: count}, (_, i) => ({person_id: standard + i, full_name: 'S' + i, roll: String(i + 1), standard, section: 'A'}))
const classes = (...list: [string, number][]) => ({standards: list.map(([name]) => ({name, sections: ['A']})), students: list.flatMap(([s, c]) => kids(s, c))})

test('rooms: each floor gets the number asked for, inside the building and without overlaps', () => {
  const {d, b} = school(3)
  for (const [level, want] of [[0, 8], [1, 12], [2, 3]]) { setRoomCount(d, b.id, level, want); assert.equal(roomsOnFloor(d, b, level).length, want) }
  assert.deepEqual(roomsOnFloor(d, b, 1).slice(0, 2).map(r => r.number), ['201', '202']); clean(d)
})
test('rooms: a longer building keeps its entrance, its rooms and stays on the campus', () => {
  const {d, b} = school(1); generateBoundary(d); setRoomCount(d, b.id, 0, 2)
  const e = entranceOf(b), at = d.rooms.map(r => [r.x, r.z]); const said = setRoomCount(d, b.id, 0, 36)
  assert.equal(roomsOnFloor(d, b, 0).length, 36, said); assert.match(said, /m long/)
  assert.deepEqual(d.rooms.slice(0, 2).map(r => [r.x, r.z]), at); assert.ok(Math.abs(entranceOf(b).x - e.x) < 1e-6); clean(d)
})
test('rooms: a neighbour stops the building, and the person hears how many fit', () => {
  const {d, b} = school(1); for (let i = 0; i < 6; i++) setupBuilding(d, {shape: 'rect', floors: 1})
  const said = setRoomCount(d, b.id, 0, 40), have = roomsOnFloor(d, b, 0).length
  assert.ok(have < 40 && have >= 4); assert.match(said, new RegExp('Only ' + have + ' rooms fit')); clean(d)
})
test('rooms: other shapes fill up without overlaps', () => { for (const s of ['L', 'U'] as BuildingShape[]) { const {d, b} = school(2, s); setRoomCount(d, b.id, 0, 8); assert.equal(roomsOnFloor(d, b, 0).length, 8); clean(d) } })
test('rooms: fewer rooms takes away empty ones only', () => {
  const {d, b} = school(1); setRoomCount(d, b.id, 0, 5)
  const last = roomsOnFloor(d, b, 0)[4]; setBenches(d, last, 10, 2)
  assert.equal(setRoomCount(d, b.id, 0, 3), ''); assert.ok(d.rooms.some(r => r.id === last.id)); assert.equal(d.rooms.length, 3)
  assert.match(setRoomCount(d, b.id, 0, 0), /1 room stayed/); assert.deepEqual(d.rooms.map(r => r.id), [last.id])
})
test('floors: a second floor brings its stairs', () => { const {d, b} = school(1); setRoomCount(d, b.id, 0, 6); assert.equal(setupFloor(d, b.id), 1); assert.ok(d.objects.some(o => o.asset === 'stairs')); setRoomCount(d, b.id, 1, 6); clean(d) })
test('pending: lists what was skipped and empties as it is done', () => {
  const {standards, students} = classes(['6', 38], ['7', 30]), d = newDesign('T'), open = () => pendingWork(d, sectionList(d, standards, students)).map(p => p.kind)
  assert.deepEqual(open(), ['building'])
  setupBuilding(d, {shape: 'rect', floors: 2}); const b = d.buildings[0]; assert.deepEqual(open(), ['rooms', 'rooms', 'class', 'class'])
  setRoomCount(d, b.id, 0, 1); setRoomCount(d, b.id, 1, 1); assert.deepEqual(open(), ['benches', 'benches', 'class', 'class'])
  assert.deepEqual(allotWaiting(d, sectionList(d, standards, students)), {done: 2, left: 0}); assert.deepEqual(open(), ['benches', 'benches'])
  for (const r of d.rooms) { setBenches(d, r, 20, 2); fillSeats(d, r, students.filter(s => s.standard === r.standard)) }
  assert.deepEqual(open(), [])
})
test('seats: a class is seated in roll order when its benches come later, and new benches seat the rest', () => {
  const {standards, students} = classes(['6', 38]), {d, b} = school(1); setRoomCount(d, b.id, 0, 1); const r = d.rooms[0]
  allotRoom(d, r.id, '6', 'A', students); assert.equal(classPlan(d, r, students).length, 0)
  setBenches(d, r, 10, 2); assert.equal(fillSeats(d, r, students), 18)
  const plan = classPlan(d, r, students); assert.deepEqual(plan.map(p => p.studentId), students.slice(0, 20).map(s => s.person_id))
  assert.equal(roomStatus(d, r, sectionList(d, standards, students)).state, 'short')
  // one more bench by hand: seated students stay, two more sit down
  const bench = d.objects.find(o => o.id === plan[0].benchId)!; bench.seats = 4; bench.width = 2.3
  const more = fillSeats(d, r, students), after = classPlan(d, r, students)
  for (const p of plan) assert.deepEqual(after.find(x => x.studentId === p.studentId), p)
  assert.equal(after.length + more, 38)
  setBenches(d, r, 19, 2); assert.equal(fillSeats(d, r, students), 0)
  assert.equal(new Set(classPlan(d, r, students).map(p => p.benchId + p.seat)).size, 38); clean(d)
})
test('benches: too many places what fits, none empties the room', () => {
  const {d, b} = school(1); setRoomCount(d, b.id, 0, 1); const r = d.rooms[0], plan = setBenches(d, r, 100, 2)!
  assert.ok(!plan.fits && plan.places.length >= 20); setBenches(d, r, 0, 2); assert.equal(roomStatus(d, r, []).state, 'benches')
})
console.log(n + ' tests passed' + (failed ? ', ' + failed + ' failed' : ''))
if (failed) process.exit(1)
