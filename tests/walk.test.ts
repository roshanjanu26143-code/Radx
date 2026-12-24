// Walk view of School Design: walls and furniture stop a person, doors and stairs let them through.
// Run: npm run test:walk
import assert from 'node:assert/strict'
import {makeBuilding, makeObject, makeRoom, newDesign} from '../src/features/school-design/defaults'
import {cutRect} from '../src/features/school-design/geometry'
import {clearView, startAtEntrance, startInRoom, startOf, walkStep, walkWorld, whereIs, type Walker, type WalkWorld} from '../src/features/school-design/walk'

let passed = 0
const test = (name: string, fn: () => void) => { try { fn(); passed++; console.log('PASS', name) } catch (e) { console.error('FAIL', name); throw e } }
const at = (x: number, z: number, feet = 0): Walker => ({x, z, feet, fall: 0})
/** Walks straight for some metres at walking speed. */
const go = (w: WalkWorld, p: Walker, dx: number, dz: number) => { const n = Math.ceil(Math.hypot(dx, dz) / 0.073); for (let i = 0; i < n; i++) p = walkStep(w, p, dx / n, dz / n, 1 / 30); return p }

const school = () => {
  const d = newDesign('Test'), b = makeBuilding(d, 0, 0, 30, 16, 2); b.entranceSide = 'south'; b.entranceOffset = 0.5; d.buildings.push(b)
  const r = makeRoom(d, b, b.floors[0].id, '101', 'classroom', -8, -3, 8, 7); r.doorSide = 'south'; r.doorOffset = 0.5; r.windowSide = 'none'; d.rooms.push(r)
  const on = {buildingId: b.id, floorId: b.floors[0].id}
  return {d, b, r, on}
}

test('walks in through the entrance, not through the wall beside it', () => {
  const {d} = school(), w = walkWorld(d)
  assert.ok(go(w, at(0, 12), 0, -8).z < 5)
  const stopped = go(w, at(8, 12), 0, -8)
  assert.ok(stopped.z > 8 && stopped.z < 8.6, 'stopped at the outer wall, z ' + stopped.z)
})
test('a room is entered through its door only', () => {
  const {d, r} = school(), w = walkWorld(d)
  assert.ok(go(w, at(-8, 3), 0, -4).z < 0, 'through the door')
  assert.ok(go(w, at(-10.5, 3), 0, -4).z > 0.5, 'not through the wall')
  assert.equal(whereIs(d, -8, -3, 0).room?.id, r.id)
})
test('door objects open a wall that has no built-in door', () => {
  const {d, r, on} = school(); r.doorSide = 'none'
  assert.ok(go(walkWorld(d), at(-8, 3), 0, -4).z > 0.5)
  d.objects.push(makeObject('door', -8, 0.43, on))
  assert.ok(go(walkWorld(d), at(-8, 3), 0, -4).z < 0)
})
test('people slide along a wall', () => {
  const {d} = school(), p = go(walkWorld(d), at(8, 9), 3, -3)
  assert.ok(p.x > 10.5 && p.z > 8)
})
test('no speed or direction gets anybody through a wall or out of a closed room', () => {
  const {d, r} = school(); r.doorSide = 'none'; const w = walkWorld(d)
  for (let a = 0; a < 360; a += 7) { const p = walkStep(w, at(-8, -3), Math.cos(a) * 20, Math.sin(a) * 20, 0.25); assert.ok(Math.abs(p.x + 8) < 4 && Math.abs(p.z + 3) < 3.5, 'angle ' + a) }
})
test('furniture blocks, also when it is turned; a low platform is stepped on', () => {
  const {d, on} = school(); d.objects.push(makeObject('cupboard', 5, 3, {...on, rotation: 30}))
  assert.ok(go(walkWorld(d), at(5, 6), 0, -2.9).z > 3.3)
  d.objects = [makeObject('stage', 5, 3, on)]
  const p = go(walkWorld(d), at(5, 6), 0, -3)
  assert.ok(p.z < 3.1 && Math.abs(p.feet - 0.6) < 0.05, 'on the stage at ' + p.feet)
})
test('hidden objects and things above the head do not block', () => {
  const {d, on} = school(); d.objects.push(makeObject('cupboard', 5, 3, {...on, hidden: true}), makeObject('ceiling_fan', 5, 4, on))
  assert.ok(go(walkWorld(d), at(5, 6), 0, -4).z < 2.2)
})
test('stairs lead to the floor above and back down', () => {
  const {d, b, on} = school(), h = b.floors[0].height
  d.objects.push(makeObject('stairs', 8, 0, {...on, height: h})); const w = walkWorld(d)
  const up = go(w, at(8, -4), 0, 8)
  assert.ok(Math.abs(up.feet - h) < 0.01, 'feet at ' + up.feet); assert.equal(whereIs(d, up.x, up.z, up.feet).level, 1)
  const down = go(w, up, 0, -8)
  assert.ok(down.feet < 0.01 && down.z < -3, 'back at ' + down.feet)
  assert.ok(go(w, at(8, 5), 0, -8).z > -0.1, 'from behind people stop where the stairs get too low')
})
test('the upper floor holds without a staircase', () => {
  const {d, b} = school(), h = b.floors[0].height, p = go(walkWorld(d), at(5, 0, h), 2, 2)
  assert.equal(p.feet, h)
})
test('start points are free: entrance, chosen room, full room, no building', () => {
  const {d, r, b, on} = school()
  for (let i = 0; i < 6; i++) d.objects.push(makeObject('cupboard', -11 + i, -0.4, on))
  const w = walkWorld(d), s = startInRoom(w, r)
  assert.equal(whereIs(d, s.x, s.z, s.feet).room?.id, r.id)
  assert.deepEqual([walkStep(w, at(s.x, s.z, s.feet), 0, 0, 0.03).x, walkStep(w, at(s.x, s.z, s.feet), 0, 0, 0.03).z], [s.x, s.z])
  const e = startAtEntrance(w, b); assert.ok(e.z > 8 && Math.abs(e.yaw) < 1e-6)
  assert.equal(startOf(w, 0, [{id: r.id}]).x, s.x)
  assert.equal(startOf(walkWorld(newDesign('Empty')), 0, []).feet, 0)
})
test('a camera behind a wall is not in view', () => {
  const {d, r} = school(); r.doorSide = 'none'; const w = walkWorld(d)
  assert.equal(clearView(w, 0, 0, 4, 8, 4), true)
  assert.equal(clearView(w, 0, -8, 5, -8, -5), false)
  assert.equal(clearView(w, 0, -8, 5, -8, 0.4), true, 'on the near side of that wall')
})
test('cutting a stairwell out of a floor keeps the rest of the area', () => {
  const area = (l: {width: number; depth: number}[]) => l.reduce((s, r) => s + r.width * r.depth, 0), f = {x: 0, z: 0, width: 10, depth: 8}
  assert.ok(Math.abs(area(cutRect(f, [{x: 1, z: 1, width: 2, depth: 5}])) - 70) < 1e-9)
  assert.ok(Math.abs(area(cutRect(f, [{x: 5, z: 0, width: 4, depth: 20}])) - 64) < 1e-9)
  assert.equal(cutRect(f, [{x: 50, z: 0, width: 4, depth: 4}]).length, 1)
})
console.log(passed + ' walk view tests passed')
