// Campus design studio: building shapes, rooms, staircases, compound wall, outside areas and the bench setup.
// Run with `npm run test:campus`.
import assert from 'node:assert/strict'
import {deleteEntities, duplicateFloor, duplicateRoom, placeAsset, rotateBuilding90} from '../src/features/school-design/actions'
import {ASSETS, isSeatingBench} from '../src/features/school-design/assets'
import {applyBenches, benchSpec, planBenches, setBenchSeats, type BenchOptions} from '../src/features/school-design/benches'
import {addElevator, addEntrance, addFacility, addFloorAbove, addMainRoad, addRoomDoor, addRoomWindows, addStaircase, connectFloors, createBuilding, createRoom, FACILITIES, furnishByType, generateBoundary, hasDoor, removeFloor, ROOM_SIZE} from '../src/features/school-design/campus'
import {newDesign} from '../src/features/school-design/defaults'
import {benchCapacity, roomCapacity} from '../src/features/school-design/examSync'
import {buildingEdges, buildingsOverlap, entranceOf, footprintArea, insideBuilding, rectInBuilding, SHAPES, shapeBlocks} from '../src/features/school-design/footprint'
import {objectFootprint, ROOM_TYPES, rectsOverlap} from '../src/features/school-design/geometry'
import {footprintInside, footprintsOverlap, isDoor, isWindow, openingsOnFloor, resizeRoom, facades, roomWall} from '../src/features/school-design/openings'
import type {BuildingShape, Room, RoomType, SchoolDesign} from '../src/features/school-design/types'
import {validateDesign} from '../src/features/school-design/validation'
import {startAtEntrance, startInRoom, walkStep, walkWorld, type Walker} from '../src/features/school-design/walk'

let n = 0, failed = 0
const test = (name: string, fn: () => void) => { try { fn(); n++; console.log('ok', name) } catch (e) { failed++; console.log('FAILED', name, '\n  ', String((e as Error).stack).split('\n').slice(0, 6).join('\n   ')) } }
const id = (r: {id: string} | string) => { assert.notEqual(typeof r, 'string', String(r)); return (r as {id: string}).id }
const school = (shape: BuildingShape = 'rect', width = 48, depth = 24, floors = 1) => { const d = newDesign('T'); id(createBuilding(d, {shape, width, depth, floors})); return {d, b: d.buildings[0]} }
const room = (d: SchoolDesign, type: RoomType = 'classroom', level = 0, w = type === 'classroom' ? 9 : ROOM_SIZE[type][0], dep = ROOM_SIZE[type][1]) => { const i = id(createRoom(d, {buildingId: d.buildings[0].id, level, type, width: w, depth: dep})); return d.rooms.find(r => r.id === i)! }
const opts = (p: Partial<BenchOptions> = {}): BenchOptions => ({model: 'wood', seats: 2, count: 20, arrangement: 'rows', replace: true, ...p})
const clean = (d: SchoolDesign) => validateDesign(d).filter(w => w.level !== 'info').map(w => w.message)

test('shapes: outline, area and walls of every standard shape agree', () => {
  for (const {value} of SHAPES) {
    const {d, b} = school(value, 60, 44); if (value === 'rect' || value === 'custom') continue
    assert.ok(b.blocks!.length > 1, value)
    assert.ok(footprintArea(b) < b.width * b.depth && footprintArea(b) > 200, value)
    // walls close: as much length faces north as south, east as west
    const len = (s: string) => buildingEdges(b).filter(e => e.side === s).reduce((t, e) => t + e.length, 0)
    assert.ok(Math.abs(len('north') - len('south')) < 1e-6 && Math.abs(len('east') - len('west')) < 1e-6, value)
    const e = entranceOf(b); assert.ok(insideBuilding(b, e.x + e.edge.nx * 0.3, e.z + e.edge.nz * 0.3) && !insideBuilding(b, e.x - e.edge.nx * 0.3, e.z - e.edge.nz * 0.3), value)
    assert.ok(facades(b, b.floors[0], []).some(f => f.holes.some(h => h.kind === 'entrance')), value)
    assert.deepEqual(clean(d), [], value)
  }
})
test('shapes: another building may stand in the open corner of an L', () => {
  const l = {x: 0, z: 0, width: 40, depth: 40, blocks: shapeBlocks('L', 40, 40, 10)}
  assert.equal(buildingsOverlap(l, {x: 10, z: 10, width: 10, depth: 10}), false)
  assert.equal(buildingsOverlap(l, {x: -15, z: 0, width: 10, depth: 10}), true)
})
test('rooms: many rooms fill every shape without overlapping or leaving the building', () => {
  for (const shape of ['rect', 'L', 'U', 'court', 'linked'] as BuildingShape[]) {
    const {d} = school(shape, 60, 44); let made = 0
    for (let i = 0; i < 40; i++) if (typeof createRoom(d, {buildingId: d.buildings[0].id, level: 0, type: 'classroom', width: 9, depth: 8}) !== 'string') made++
    assert.ok(made >= 6, shape + ' ' + made); assert.deepEqual(clean(d), [], shape)
    for (const r of d.rooms) assert.ok(d.objects.some(o => o.roomId === r.id && isDoor(o.asset)), 'door')
  }
})
test('rooms: a full floor says so and a missing floor too', () => {
  const {d, b} = school('rect', 20, 10)
  room(d); room(d)
  assert.match(String(createRoom(d, {buildingId: b.id, level: 0, type: 'classroom', width: 9, depth: 8})), /no free space/)
  assert.match(String(createRoom(d, {buildingId: b.id, level: 1, type: 'classroom', width: 9, depth: 8})), /no First Floor/)
})
test('rooms: a copy goes to free floor, turned when it is across the corridor', () => {
  const {d} = school('rect', 20, 24), r = room(d); furnishByType(d, r)
  for (let i = 0; i < 3; i++) id(duplicateRoom(d, r.id, 0))
  assert.equal(d.rooms.length, 4); assert.deepEqual(clean(d), [])
  for (const c of d.rooms) for (const o of d.objects.filter(x => x.roomId === c.id && !isDoor(x.asset) && !isWindow(x.asset))) assert.ok(footprintInside(o, c, 0.1), o.name)
  assert.equal(typeof duplicateRoom(d, r.id, 0), 'string')
})
test('rooms: dropped on another room it takes the nearest free place', () => {
  const {d, b} = school(); const r = room(d); id(placeAsset(d, ASSETS.find(a => a.special === 'room' && a.roomType === 'classroom')!.key, r.x, r.z, 0) as {id: string})
  assert.equal(d.rooms.length, 2); assert.ok(!rectsOverlap(d.rooms[0], d.rooms[1])); assert.ok(rectInBuilding(b, d.rooms[1]))
})
test('rooms: every kind gets fitting furniture that stands clear', () => {
  for (const {value} of ROOM_TYPES) {
    const {d} = school(); const r = room(d, value)
    furnishByType(d, r)
    const own = d.objects.filter(o => o.roomId === r.id && !isDoor(o.asset) && !isWindow(o.asset) && o.y < 1.8)
    if (value !== 'exam_hall') assert.ok(own.length >= 3, value + ' ' + own.length)
    own.forEach((o, i) => { assert.ok(footprintInside(o, r, 0.02), value + ' ' + o.name); own.slice(i + 1).forEach(p => assert.ok(!footprintsOverlap(o, p) || o.y >= p.y + p.height || p.y >= o.y + o.height || o.y !== p.y, value + ': ' + o.name + ' / ' + p.name)) })
    assert.equal(furnishByType(d, r), 0, 'again adds nothing')
  }
})
test('rooms: missing doors and windows are added once', () => {
  const {d} = school(); const r = room(d); d.objects = []
  assert.ok(!hasDoor(d, r)); assert.ok(addRoomDoor(d, r)); assert.ok(hasDoor(d, r)); assert.ok(!addRoomDoor(d, r))
  assert.ok(addRoomWindows(d, r) > 0); assert.equal(addRoomWindows(d, r), 0)
  assert.ok(facades(d.buildings[0], d.buildings[0].floors[0], openingsOnFloor(d, r.floorId)).length === 4)
})
test('benches: 20 wooden benches with two seats give 40 students', () => {
  const {d} = school('rect', 48, 26); const r = room(d, 'classroom', 0, 9, 10.5), p = planBenches(d, r, opts())
  assert.ok(p.fits); assert.equal(p.places.length, 20); assert.equal(p.capacity, 40)
  furnishByType(d, r); applyBenches(d, r, planBenches(d, r, opts()), true)
  assert.equal(d.objects.filter(o => o.roomId === r.id && isSeatingBench(o.asset)).length, 20)
  assert.equal(roomCapacity(d, r), 40); assert.deepEqual(clean(d), [])
})
test('benches: never touch walls, doors, furniture or each other, in any model and arrangement', () => {
  for (const type of ['rows', 'u', 'custom'] as const) for (const model of ['wood', 'metal', 'modern', 'single'] as const) for (const seats of [2, 3, 4]) {
    const {d} = school('rect', 48, 26); const r = room(d, 'classroom', 0, 10, 9); furnishByType(d, r)
    const p = planBenches(d, r, opts({arrangement: type, model, seats, count: 14})); applyBenches(d, r, p, true)
    const mine = d.objects.filter(o => o.roomId === r.id && isSeatingBench(o.asset)); assert.ok(mine.length > 0, type + model + seats)
    const rest = d.objects.filter(o => o.roomId === r.id && !isSeatingBench(o.asset) && o.y < 0.7 && !isWindow(o.asset))
    mine.forEach((o, i) => { assert.ok(footprintInside(o, {...r, width: r.width - roomWall(r) * 2, depth: r.depth - roomWall(r) * 2}, 0.02)); assert.equal(benchCapacity(o), model === 'single' ? 1 : seats)
      ;[...mine.slice(i + 1), ...rest].forEach(q => assert.ok(!footprintsOverlap(o, q), type + ' ' + model + seats + ': ' + o.name + ' / ' + q.name)) })
  }
})
test('benches: too many for the room gives the real maximum and working suggestions', () => {
  const {d} = school('rect', 60, 30); const r = room(d, 'classroom', 0, 7, 7), p = planBenches(d, r, opts({count: 30}))
  assert.equal(p.fits, false); assert.ok(p.max > 0 && p.max < 30); assert.equal(p.places.length, p.max); assert.ok(p.suggestions.length > 0)
  for (const s of p.suggestions) { const c = structuredClone(d), q = c.rooms[0]; if (s.room) resizeRoom(c, q, s.room); assert.ok(planBenches(c, q, opts({count: 30, ...s.patch})).fits, s.label) }
})
test('benches: adding without replacing keeps the ones that are there', () => {
  const {d} = school('rect', 48, 26); const r = room(d, 'classroom', 0, 9, 10)
  applyBenches(d, r, planBenches(d, r, opts({count: 6})), true); const first = d.objects.filter(o => isSeatingBench(o.asset)).map(o => o.id)
  applyBenches(d, r, planBenches(d, r, opts({count: 6, replace: false})), false)
  assert.ok(first.every(i => d.objects.some(o => o.id === i))); assert.equal(d.objects.filter(o => isSeatingBench(o.asset)).length, 12); assert.deepEqual(clean(d), [])
})
test('benches: changing the seats changes the model and its width', () => {
  const s = benchSpec('modern', 2), o = {id: 'x', asset: s.asset, name: '', x: 0, z: 0, y: 0, rotation: 0, width: s.width, depth: s.depth, height: s.height, seats: 2, unavailableSeats: [2, 4]}
  setBenchSeats(o, 4); assert.equal(o.asset, 'bench_modern4'); assert.equal(benchCapacity(o), 4); assert.ok(o.width > 2)
})
const walkTo = (w: ReturnType<typeof walkWorld>, at: Walker, path: [number, number][]) => { for (const [x, z] of path) for (let i = 0; i < 600 && Math.hypot(x - at.x, z - at.z) > 0.08; i++) { const k = Math.min(0.06, Math.hypot(x - at.x, z - at.z)) / Math.hypot(x - at.x, z - at.z); at = walkStep(w, at, (x - at.x) * k, (z - at.z) * k, 1 / 60) } return at }
test('stairs: one place on every floor, and a person can climb to the top', () => {
  const {d, b} = school('rect', 40, 24, 3)
  for (const l of [0, 1, 2]) { room(d, 'classroom', l); room(d, 'classroom', l) }
  id(addStaircase(d, b.id)); assert.equal(d.objects.filter(o => o.asset === 'stairs').length, 2); assert.deepEqual(clean(d), [])
  const s = d.objects.filter(o => o.asset === 'stairs')[0], w = walkWorld(d), turned = s.rotation % 180 !== 0, lane = 1.75
  const pt = (u: number, v: number): [number, number] => turned ? [s.x + v, s.z + u] : [s.x + u, s.z + v]
  const lap: [number, number][] = [pt(0, -2.9), pt(0, 2.9), pt(lane, 2.9), pt(lane, -2.9)]
  const [x, z] = pt(0, -2.9); let at: Walker = {x, z, feet: 0, fall: 0}
  at = walkTo(w, at, lap); assert.ok(Math.abs(at.feet - 3.4) < 0.05, 'first floor ' + at.feet)
  at = walkTo(w, at, lap); assert.ok(Math.abs(at.feet - 6.8) < 0.05, 'second floor ' + at.feet)
  assert.match(String(addStaircase(school().d, 'x')), /not found/)
})
test('stairs and lift follow when floors are added, copied and removed', () => {
  const {d, b} = school('rect', 40, 24, 2); id(addStaircase(d, b.id)); id(addElevator(d, b.id)); room(d)
  const count = (a: string) => d.objects.filter(o => o.asset === a).length
  assert.equal(addFloorAbove(d, b.id), 2); assert.equal(count('stairs'), 2); assert.equal(count('elevator'), 3)
  assert.equal(duplicateFloor(d, b.id, 0), 3); connectFloors(d, b.id); assert.equal(count('stairs'), 3); assert.equal(count('elevator'), 4); assert.equal(d.rooms.length, 2)
  removeFloor(d, b.id, 1); assert.equal(b.floors.length, 3); assert.deepEqual(b.floors.map(f => f.level).sort(), [0, 1, 2]); assert.equal(count('stairs'), 2); assert.equal(d.rooms.length, 2)
  assert.equal(d.rooms[1].number, '301'); assert.deepEqual(clean(d), [])
})
test('compound wall: closed except for the gate, made again without doubles, hand-made walls stay', () => {
  const {d} = school(); generateBoundary(d)
  const total = () => d.objects.filter(o => o.asset === 'boundary_wall' && o.role).reduce((s, o) => s + o.width, 0), around = 2 * (d.campus.width + d.campus.depth) - 8 * 0.35
  assert.ok(Math.abs(total() - (around - 6)) < 0.1); assert.equal(d.objects.filter(o => o.asset === 'gate').length, 1)
  const count = d.objects.length; d.campus.width = 200; generateBoundary(d, {height: 3}); assert.equal(d.objects.length, count); assert.ok(d.objects.every(o => o.asset !== 'boundary_wall' || o.height === 3))
  id(placeAsset(d, 'boundary_wall', 0, 40, 0) as {id: string}); generateBoundary(d); assert.equal(d.objects.filter(o => o.asset === 'boundary_wall' && !o.role).length, 1)
})
test('nobody walks out of the campus, through the wall or through the open gate', () => {
  const {d} = school(); generateBoundary(d); const w = walkWorld(d), g = d.objects.find(o => o.asset === 'gate')!
  for (const [x, z] of [[g.x, 400], [-400, 30], [400, 40], [30, 400]] as [number, number][]) {
    let at: Walker = {...startAtEntrance(w, d.buildings[0]), fall: 0}; if (x === g.x) at = {...at, x: g.x}
    for (let i = 0; i < 4000; i++) { const l = Math.hypot(x - at.x, z - at.z); at = walkStep(w, at, (x - at.x) / l * 0.1, (z - at.z) / l * 0.1, 1 / 60) }
    assert.ok(Math.abs(at.x) <= d.campus.width / 2 && Math.abs(at.z) <= d.campus.depth / 2, at.x + ',' + at.z)
  }
})
test('outside: entrance, main road and all facilities find free ground', () => {
  const {d, b} = school(); generateBoundary(d); assert.ok(addEntrance(d, b.id, 'My school') >= 5); assert.equal(addEntrance(d, b.id), 0); assert.ok(addMainRoad(d) > 0)
  for (const f of FACILITIES) assert.equal(typeof addFacility(d, f.id), 'number', f.id)
  const surfaces = d.objects.filter(o => ['parking', 'playground', 'garden', 'sports_court', 'bus_parking', 'road'].includes(o.asset)).map(objectFootprint)
  for (const s of surfaces) assert.ok(!rectsOverlap(s, b), 'on a building')
  assert.ok(d.objects.some(o => o.text === 'My school'))
  deleteEntities(d, [{kind: 'building', id: b.id}]); assert.ok(!d.objects.some(o => o.role === 'entrance'))
})
test('turning a building turns its outline, rooms and entrance', () => {
  const {d, b} = school('L', 50, 40); b.entranceSide = 'east'; b.entranceOffset = 0.1; for (let i = 0; i < 4; i++) room(d)
  const e = entranceOf(b); for (let i = 0; i < 4; i++) { rotateBuilding90(d, b.id); assert.deepEqual(clean(d).filter(m => m.includes('outside')), []) }
  const f = entranceOf(b); assert.ok(Math.hypot(e.x - f.x, e.z - f.z) < 1e-6)
})
test('walk: a room of an L-shaped building can be entered from its corridor', () => {
  const {d} = school('L', 60, 44); const rs: Room[] = Array.from({length: 5}, () => room(d)); const w = walkWorld(d)
  for (const r of rs) { const s = startInRoom(w, r); assert.ok(Math.abs(s.x - r.x) < r.width / 2 && Math.abs(s.z - r.z) < r.depth / 2) }
})
console.log(n + ' tests passed' + (failed ? ', ' + failed + ' failed' : ''))
if (failed) process.exit(1)
