// Exam seating acceptance tests: different School Design layouts, bench counts, capacities, irregular arrangements
// and modified floor plans. Run: npm run test:seating
import assert from 'node:assert/strict'
import {allocateSession, neighbours, reassign, validatePlan, type CohortIn, type PlacedSeat} from '../src/features/exam-seating/engine'
import {diffLayouts, parseRoom, roomSeatCapacity, seatCode, seatsInFillOrder, toView, type ExamRoomRow} from '../src/features/exam-seating/model'
import {planChartPages} from '../src/features/exam-seating/printLayout'
import {benchLayout, benchNumbersFor, roomCapacity, roomFront, roomMeta} from '../src/features/school-design/examSync'
import {furnishClassroom, makeBuilding, makeObject, makeRoom, newDesign} from '../src/features/school-design/defaults'

let passed = 0
const test = (name: string, fn: () => void) => { try { fn(); passed++; console.log('PASS', name) } catch (e) { console.error('FAIL', name); throw e } }

// bench helper in School Design's saved format (metres from room centre)
const bench = (n: number, xm: number, zm: number, cap: number, extra: Record<string, unknown> = {}) => {
  const width = cap === 1 ? 0.6 : cap === 2 ? 1.2 : 1.65
  const rot = Number(extra.rotation ?? 0)
  const seats = Array.from({length: cap}, (_, i) => {
    const off = (i + 0.5) / cap * width - width / 2
    const a = -rot * Math.PI / 180
    return {seat: i + 1, label: String(i + 1), xm: +(xm + off * Math.cos(a) - 0.25 * Math.sin(a)).toFixed(2), zm: +(zm + off * Math.sin(a) + 0.25 * Math.cos(a)).toFixed(2), available: !(extra.off as number[] ?? []).includes(i + 1)}
  })
  return {benchNumber: n, label: String(extra.label ?? n), capacity: cap, available: extra.available !== false, xm, zm, rotation: rot, width, depth: 0.5, seats}
}
const room = (id: string, name: string, benches: unknown[], meta: Record<string, unknown> = {}): ExamRoomRow => ({id, room_name: name, capacity: 1, bench_layout: benches,
  design_meta: {buildingName: 'Main Block', buildingCode: 'BLK-A', floorLevel: 0, floorName: 'Ground Floor', floorCode: 'GF', roomNumber: '101', widthM: 8, depthM: 7, front: 'north', ...meta}})
const students = (prefix: string, n: number) => Array.from({length: n}, (_, i) => ({id: prefix + (i + 1), name: prefix + ' Student ' + (i + 1), roll: String(i + 1)}))
const cohort = (key: string, standard: string, n: number, subject = 'Maths'): CohortIn => ({key, subject, standard, section: 'A', students: students(key, n)})
const placed = (r: ReturnType<typeof allocateSession>, slot = 's1'): PlacedSeat[] => r.allocations.map(a => ({cohortKey: a.cohortKey, studentId: a.studentId, roomId: a.roomId, benchNumber: a.benchNumber, seat: a.seat, slot}))

// Layout 1: regular 4 x 3 two-seat benches
const regular = parseRoom(room('r1', 'BLK-A-GF-101', Array.from({length: 12}, (_, i) => bench(i + 1, -2.4 + (i % 3) * 2.4, -2 + Math.floor(i / 3) * 1.3, 2))))
// Layout 2: irregular hall: mixed 1/2/3-seat benches, a rotated bench, a gap, an unavailable bench and an unavailable seat, custom IDs
const irregular = parseRoom(room('r2', 'BLK-B-FF-205', [
  bench(1, -3, -2.5, 3, {label: 'A1'}), bench(2, 0.2, -2.5, 2, {label: 'A2'}), bench(5, 3, -2.4, 1, {label: 'D1'}),
  bench(7, -2.6, 0.1, 2, {label: 'C1', rotation: 90}), bench(8, 1.1, 0.4, 3, {label: 'C2', off: [2]}),
  bench(9, 0, 2.4, 2, {label: 'X9', available: false}), bench(11, 2.8, 2.6, 1, {label: 'E5'}),
], {front: 'east', widthM: 9, depthM: 7.5, buildingName: 'Science Block', buildingCode: 'BLK-B', floorLevel: 1, floorName: 'First Floor', floorCode: 'FF', roomNumber: '205'}))

test('capacity = sum of available individual seats (regular)', () => assert.equal(roomSeatCapacity(regular), 24))
test('capacity respects mixed bench sizes, unavailable bench and seat (irregular)', () => {
  // 3 + 2 + 1 + 2 + (3 - 1) + 0 + 1
  assert.equal(roomSeatCapacity(irregular), 11)
  assert.deepEqual(irregular.benches.map(b => b.label), ['A1', 'A2', 'D1', 'C1', 'C2', 'X9', 'E5'])
  assert.equal(irregular.benches.find(b => b.label === 'X9')!.available, false)
})
test('room without saved benches has no seats (no artificial benches)', () => {
  const empty = parseRoom({id: 'r0', room_name: '190', capacity: 40, bench_layout: []})
  assert.equal(roomSeatCapacity(empty), 0)
  assert.ok(empty.issues[0].includes('No benches'))
})
test('legacy layout (row / column only) uses saved benches and flags itself', () => {
  const legacy = parseRoom({id: 'rl', room_name: 'OLD', capacity: 6, bench_layout: [{benchNumber: 1, capacity: 2, row: 1, column: 1}, {benchNumber: 2, capacity: 3, row: 1, column: 2}, {benchNumber: 3, capacity: 1, row: 2, column: 1}]})
  assert.equal(roomSeatCapacity(legacy), 6)
  assert.equal(legacy.legacy, true)
})
test('fill order starts at the front of the room (front = east => largest x first)', () => {
  const order = seatsInFillOrder(irregular)
  assert.ok(order[0].seat.xm >= order[order.length - 1].seat.xm)
  assert.deepEqual(toView('east', 3, 0), {u: 0, v: -3})
})
test('neighbours: same-bench seats are always neighbours', () => {
  const n = neighbours(regular, 0.9)
  assert.ok(n.get('r1#1#1')!.some(x => x.key === 'r1#1#2' && x.sameBench))
})

for (const [name, rooms] of [['regular', [regular]], ['irregular', [irregular]], ['both rooms', [irregular, regular]]] as const) {
  test('allocation uses only real available seats, no duplicates (' + name + ')', () => {
    const cap = rooms.reduce((s, r) => s + roomSeatCapacity(r), 0)
    const res = allocateSession([...rooms], [cohort('s6', 'Std 6', 9), cohort('s7', 'Std 7', 8), cohort('s8', 'Std 8', 6, 'Science')])
    assert.equal(res.capacity, cap)
    assert.equal(res.allocations.length, Math.min(23, cap))
    assert.equal(res.unseated.length, Math.max(0, 23 - cap))
    assert.deepEqual(validatePlan([...rooms], placed(res)), [])
    for (const a of res.allocations) {
      const r = rooms.find(x => x.id === a.roomId)!, b = r.benches.find(x => x.benchNumber === a.benchNumber)!, s = b.seats.find(x => x.seat === a.seat)!
      assert.ok(b.available && s.available, 'seat is usable')
      assert.equal(a.seatRef, seatCode(r, b, s))
    }
  })
}
test('mixing: two standards never share a two-seat bench', () => {
  const res = allocateSession([regular], [cohort('a', 'Std 9', 12), cohort('b', 'Std 10', 12)])
  assert.equal(res.allocations.length, 24)
  assert.equal(res.conflicts.filter(c => c.sameBench).length, 0)
})
test('mixing: one standard with spare seats leaves real seats EMPTY instead of pairing', () => {
  const res = allocateSession([regular], [cohort('a', 'Std 9', 12)])
  assert.equal(res.allocations.length, 12)
  assert.equal(res.conflicts.filter(c => c.sameBench).length, 0)
})
test('mixing rule "subject" separates subjects, not standards', () => {
  const res = allocateSession([regular], [cohort('a', 'Std 9', 12, 'Maths'), cohort('b', 'Std 9', 12, 'Physics')], {rule: 'subject', neighbourDistance: 0.9, useSpareSeats: true})
  assert.equal(res.conflicts.filter(c => c.sameBench).length, 0)
})
test('overflow: students beyond real capacity are reported unseated', () => {
  const res = allocateSession([irregular], [cohort('a', 'Std 9', 10), cohort('b', 'Std 10', 10)])
  assert.equal(res.allocations.length, 11)
  assert.equal(res.unseated.length, 9)
})
test('seat reference uses the saved room ID, actual bench ID and seat', () => {
  const b = irregular.benches.find(x => x.label === 'C2')!
  assert.equal(seatCode(irregular, b, b.seats[2]), 'BLK-B-FF-205-BC2-S3')
})
test('modified floor plan: added, removed, moved, capacity and availability changes are detected', () => {
  const after = parseRoom(room('r2', 'BLK-B-FF-205', [
    bench(1, -3, -2.5, 3, {label: 'A1'}), bench(2, 0.6, -2.5, 2, {label: 'A2'}) /* moved */, bench(5, 3, -2.4, 2, {label: 'D1'}) /* 1 -> 2 seats */,
    bench(7, -2.6, 0.1, 2, {label: 'C1', rotation: 90, off: [1]}) /* seat off */, bench(8, 1.1, 0.4, 3, {label: 'C2', off: [2]}),
    bench(9, 0, 2.4, 2, {label: 'X9', available: false}), bench(12, -1, 2.6, 2, {label: 'N1'}) /* added; 11 removed */,
  ], {front: 'east'}))
  const kinds = diffLayouts([irregular], [after]).map(c => c.kind + ':' + c.bench).sort()
  assert.deepEqual(kinds, ['added:N1', 'availability:C1', 'capacity:D1', 'moved:A2', 'removed:E5'])
  // a saved plan on the removed bench is now invalid
  const plan: PlacedSeat[] = [{cohortKey: 'a', studentId: 'x', roomId: 'r2', benchNumber: 11, seat: 1, slot: 's'}, {cohortKey: 'a', studentId: 'y', roomId: 'r2', benchNumber: 7, seat: 1, slot: 's'}]
  const issues = validatePlan([after], plan)
  assert.equal(issues.length, 2)
  assert.ok(issues[0].message.includes('no longer exists'))
  assert.ok(issues[1].message.includes('unavailable'))
})
test('validation catches duplicate seats and duplicate students', () => {
  const plan: PlacedSeat[] = [
    {cohortKey: 'a', studentId: 'x', roomId: 'r1', benchNumber: 1, seat: 1, slot: 's'},
    {cohortKey: 'b', studentId: 'y', roomId: 'r1', benchNumber: 1, seat: 1, slot: 's'},
    {cohortKey: 'a', studentId: 'x', roomId: 'r1', benchNumber: 2, seat: 1, slot: 's'},
  ]
  const msgs = validatePlan([regular], plan).map(i => i.message).join(' | ')
  assert.ok(msgs.includes('two students'))
  assert.ok(msgs.includes('seated twice'))
})
test('manual reassignment moves to an empty seat and swaps with an occupied one, never onto unavailable seats', () => {
  const base: PlacedSeat[] = [{cohortKey: 'a', studentId: 'x', roomId: 'r2', benchNumber: 1, seat: 1, slot: 's'}, {cohortKey: 'b', studentId: 'y', roomId: 'r2', benchNumber: 2, seat: 1, slot: 's'}]
  const id = <T,>(s: T) => s
  const moved = reassign(base, 'x', 's', {roomId: 'r2', benchNumber: 5, seat: 1}, [irregular], id) as PlacedSeat[]
  assert.equal(moved[0].benchNumber, 5)
  const swapped = reassign(base, 'x', 's', {roomId: 'r2', benchNumber: 2, seat: 1}, [irregular], id) as PlacedSeat[]
  assert.deepEqual([swapped[0].benchNumber, swapped[1].benchNumber], [2, 1])
  assert.equal(typeof reassign(base, 'x', 's', {roomId: 'r2', benchNumber: 8, seat: 2}, [irregular], id), 'string')
  assert.equal(typeof reassign(base, 'x', 's', {roomId: 'r2', benchNumber: 9, seat: 1}, [irregular], id), 'string')
  assert.equal(typeof reassign(base, 'x', 's', {roomId: 'r2', benchNumber: 3, seat: 1}, [irregular], id), 'string')
})
test('print plan: one uniform scale; orientation follows the room shape; big halls paginate', () => {
  const wide = parseRoom(room('w', 'HALL', Array.from({length: 10}, (_, i) => bench(i + 1, -6 + i * 1.4, 0, 2)), {widthM: 15, depthM: 4}))
  const tall = parseRoom(room('t', 'TALL', Array.from({length: 8}, (_, i) => bench(i + 1, 0, -4 + i * 1.1, 2)), {widthM: 4, depthM: 10}))
  assert.equal(planChartPages(wide).orientation, 'landscape')
  assert.equal(planChartPages(tall).orientation, 'portrait')
  assert.equal(planChartPages(regular).tiles.length, 1)
  const hall = parseRoom(room('h', 'AUD', Array.from({length: 200}, (_, i) => bench(i + 1, -14 + (i % 20) * 1.45, -14 + Math.floor(i / 20) * 2.9, 2)), {widthM: 30, depthM: 30}))
  const p = planChartPages(hall)
  assert.ok(p.tiles.length > 1, 'auditorium splits into pages')
  assert.ok(p.mmPerMetre >= 16)
  assert.ok(p.tiles.every(t => t.parts === p.tiles.length))
})


// ---------- School Design → saved seat records → seating model (same code the app runs) ----------

const design = newDesign('Test campus')
const bld = makeBuilding(design, 0, 0, 30, 14, 2); design.buildings.push(bld)
const cls = makeRoom(design, bld, bld.floors[1].id, '201', 'classroom', 0, 0, 9, 7.5); design.rooms.push(cls)
design.objects.push(...furnishClassroom(cls, 'bench2'))
const toRow = () => { const layout = benchLayout(design, cls); return {layout, row: {id: 'x', room_name: 'BLK-A-FF-201', capacity: 1, bench_layout: JSON.parse(JSON.stringify(layout)), design_meta: JSON.parse(JSON.stringify(roomMeta(design, cls, layout)))} as ExamRoomRow} }

test('School Design save round-trips into the seating model with the same seats', () => {
  const {layout, row} = toRow()
  const parsed = parseRoom(row)
  assert.equal(roomSeatCapacity(parsed), roomCapacity(design, cls))
  assert.equal(parsed.benches.length, layout.length)
  assert.equal(parsed.meta.floorName, 'First Floor')
  assert.equal(parsed.meta.front, 'north')
  assert.equal(parsed.legacy, false)
})
test('bench numbers stay stable when benches move; new benches get the next free number', () => {
  const benches = design.objects.filter(o => o.asset === 'bench2')
  const before = benchNumbersFor(design, cls.id)
  benches.forEach(b => { b.benchNumber = before.get(b.id) })
  const last = benches[benches.length - 1]
  last.x -= 3; last.z -= 2 // moved to the front-left
  const after = benchNumbersFor(design, cls.id)
  assert.equal(after.get(last.id), before.get(last.id))
  const extra = makeObject('bench3', cls.x + 3.5, cls.z + 3, {buildingId: cls.buildingId, floorId: cls.floorId, roomId: cls.id, seats: 3})
  design.objects.push(extra)
  assert.equal(benchNumbersFor(design, cls.id).get(extra.id), benches.length + 1)
})
test('unavailable benches / seats and custom bench IDs reach the seat records', () => {
  const benches = design.objects.filter(o => o.roomId === cls.id && (o.asset === 'bench2' || o.asset === 'bench3'))
  const total = roomCapacity(design, cls)
  benches[0].unavailable = true
  benches[1].unavailableSeats = [2]
  benches[2].benchLabel = 'R1-C3'
  assert.equal(roomCapacity(design, cls), total - benches[0].seats! - 1 + 0)
  const parsed = parseRoom(toRow().row)
  assert.equal(roomSeatCapacity(parsed), roomCapacity(design, cls))
  assert.ok(parsed.benches.some(b => b.label === 'R1-C3'))
})
test('front of the room follows the board position', () => {
  const r2 = makeRoom(design, bld, bld.floors[0].id, '102', 'classroom', 10, 0, 8, 7); design.rooms.push(r2)
  design.objects.push(makeObject('whiteboard', r2.x + 3.9, r2.z, {roomId: r2.id, rotation: 90}))
  assert.equal(roomFront(design, r2), 'east')
})

console.log('\n' + passed + ' tests passed (with School Design round-trip)')
