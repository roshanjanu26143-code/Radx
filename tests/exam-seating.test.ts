// Exam seating acceptance tests: different School Design layouts, bench counts, capacities, irregular arrangements
// and modified floor plans. Run: npm run test:seating
import assert from 'node:assert/strict'
import {allocateSession, neighbours, reassign, validatePlan, type CohortIn, type PlacedSeat} from '../src/features/exam-seating/engine'
import {diffLayouts, parseRoom, roomSeatCapacity, seatCode, seatsInFillOrder, toView, type ExamRoomRow} from '../src/features/exam-seating/model'
import {benchGrid, invigilatorSheets, seatsAcross} from '../src/features/exam-seating/documents'
import {benchLayout, benchNumbersFor, roomCapacity, roomFront, roomMeta} from '../src/features/school-design/examSync'
import {furnishClassroom, makeBuilding, makeObject, makeRoom, newDesign} from '../src/features/school-design/defaults'
import {autoBenches, autoSeat, seatsNeeded, benchGridFacing, cleanPlan, planFromSaved, placeStudent, seatRows, seatSpots, sessionCohorts, sessionKey, usableSeats} from '../src/features/school-design/seating'
import {autoSeat as seatWithRules, busyRooms, DEFAULT_RULES, dutyRows, assignInvigilators, seatRecords, seatsUnderRules} from '../src/features/school-design/seating'
import {misplacedBenches, type ExamData, type ExamSchedule, type StudentInfo} from '../src/features/school-design/examSync'
import {allotRoom, arrangeClass, autoAllot, classCapacity, classPlan, placeInClass, releaseRoom, roomChoices, sectionList} from '../src/features/school-design/classAllotment'
import {makeOpeningsEditable, openingsOnFloor, resizeRoom, roomSideHoles, SIDES} from '../src/features/school-design/openings'
import {planRooms} from '../src/features/exam-seating/planRooms'
import {roomReports} from '../src/features/school-design/seatReports'
import {buildWorkbook, sheetNames} from '../src/utils/xlsx'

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
test('invigilator sheet: a hall is printed in readable parts and every bench is there once', () => {
  const hall = parseRoom(room('h', 'AUD', Array.from({length: 200}, (_, i) => bench(i + 1, -14 + (i % 20) * 1.45, -14 + Math.floor(i / 20) * 2.9, 2)), {widthM: 30, depthM: 30}))
  assert.deepEqual([benchGrid(hall).rows, benchGrid(hall).cols], [10, 20])
  const doc = invigilatorSheets([hall], [{studentId: 's', name: 'S', roll: '1', standard: 'Standard 5', section: 'A', subject: 'Maths', roomId: 'h', benchNumber: 200, seat: 2, seatRef: '', date: '2026-12-01', start: '09:00', end: '10:00'}], {examName: 'E', academicYear: '', status: '', filters: '', duty: () => ({invigilator: '', supervisor: ''})})
  assert.ok(typeof doc !== 'string')
  const parts = doc.sections[0].blocks.flatMap(b => b.kind === 'benches' ? [b] : [])
  assert.deepEqual(parts.map(p => p.cols), [8, 8, 4])
  assert.equal(new Set(parts.flatMap(p => p.benches.map(b => b.label))).size, 200)
  assert.deepEqual(parts[2].benches.find(b => b.label === 'Bench 200')?.lines, ['Empty', '1 S (5 A)'])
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

// ---------- 3D Exam Seating page: auto benches, auto / manual seating, save round-trip ----------
{
  const d = newDesign()
  const b = makeBuilding(d, 0, 0, 40, 14, 1); d.buildings.push(b)
  const hall = makeRoom(d, b, b.floors[0].id, '101', 'classroom', -8, 0, 10, 9); d.rooms.push(hall)
  const side = makeRoom(d, b, b.floors[0].id, '102', 'classroom', 6, 0, 8, 7); d.rooms.push(side)
  const inside = (r: typeof hall, x: number, z: number) => Math.abs(x - r.x) <= r.width / 2 && Math.abs(z - r.z) <= r.depth / 2
  const mk = (id: string, std: string, sec: string, n: number): StudentInfo[] => Array.from({length: n}, (_, i) => ({person_id: id + (i + 1), full_name: id + ' ' + (i + 1), roll: String(i + 1), standard: std, section: sec}))
  const schedules: ExamSchedule[] = [
    {id: 'p9', academic_year: '2026-27', exam_name: 'Term 1', standard_name: 'Std 9', section_name: 'A', subject_name: 'Maths', exam_date: '2027-01-10', start_time: '09:30:00', end_time: '12:30:00'},
    {id: 'p10', academic_year: '2026-27', exam_name: 'Term 1', standard_name: '10', section_name: 'A', subject_name: 'Science', exam_date: '2027-01-10', start_time: '09:30:00', end_time: '12:30:00'},
  ]
  const studentsList = [...mk('n', '9', 'A', 23), ...mk('t', 'Std 10', 'a', 20)]
  const data: ExamData = {schedules, seats: [], students: new Map(studentsList.map(s => [s.person_id, s])), examRooms: new Map()}
  const session = sessionKey(schedules[0])

  test('session dataset matches students to papers by standard and section', () => {
    const cohorts = sessionCohorts(data, 'Term 1', session)
    assert.deepEqual(cohorts.map(c => c.students.length), [23, 20])
  })
  test('auto bench grid faces the room front and stays inside the room', () => {
    for (const [front, rot] of [['north', 0], ['south', 180], ['east', 270], ['west', 90]] as const) {
      const g = benchGridFacing(hall, front, 'bench2', 'exam')
      assert.ok(g.length > 4, front)
      assert.ok(g.every(o => o.rotation === rot && inside(hall, o.x, o.z) && o.roomId === hall.id), front)
    }
  })
  test('auto benches: just enough seats for the session, board added, room opened for exams', () => {
    const need = seatsNeeded(sessionCohorts(data, 'Term 1', session), 'standard', 2)
    assert.equal(need, 46) // 23 Std 9 students need a bench each to keep standards apart
    assert.equal(seatsNeeded(sessionCohorts(data, 'Term 1', session), 'none', 2), 43)
    const res = autoBenches(d, [hall.id, side.id], 'bench2', 'exam', need)
    assert.equal(res.seats, 46)
    assert.equal(res.short, 0)
    assert.ok(d.objects.some(o => o.roomId === hall.id && o.asset === 'blackboard'))
    assert.ok(hall.examAvailable)
    assert.equal(usableSeats(d, hall) + usableSeats(d, side), res.seats)
    assert.ok(seatSpots(d, [hall, side]).every(s => inside(s.roomId === hall.id ? hall : side, s.x, s.z)))
  })
  test('auto benches report the shortfall when rooms are too small', () => {
    const d2 = structuredClone(d)
    const res = autoBenches(d2, [d2.rooms[1].id], 'desk_single', 'exam', 500)
    assert.ok(res.short > 0)
  })
  let plan = autoSeat(d, [hall.id, side.id], sessionCohorts(data, 'Term 1', session), 'standard')
  test('auto seating seats everyone once, one student per seat, standards kept apart on a bench', () => {
    assert.equal(plan.plan.length, 43); assert.equal(plan.unseated, 0)
    assert.equal(new Set(plan.plan.map(p => p.benchId + '#' + p.seat)).size, 43)
    assert.equal(plan.sameBench, 0)
  })
  test('manual move swaps with the student on the target seat', () => {
    const [a, bb] = plan.plan
    const next = placeStudent(plan.plan, a, bb)
    assert.equal(next.find(p => p.studentId === a.studentId)!.benchId + next.find(p => p.studentId === a.studentId)!.seat, bb.benchId + bb.seat)
    assert.equal(next.find(p => p.studentId === bb.studentId)!.benchId + next.find(p => p.studentId === bb.studentId)!.seat, a.benchId + a.seat)
    assert.equal(next.length, plan.plan.length)
  })
  test('deleting a bench unseats its students', () => {
    const gone = plan.plan[0].benchId
    const d2 = structuredClone(d); d2.objects = d2.objects.filter(o => o.id !== gone)
    const kept = cleanPlan(d2, plan.plan)
    assert.ok(kept.length < plan.plan.length && !kept.some(p => p.benchId === gone))
  })
  test('saved rows come back onto the same benches and seats', () => {
    hall.examRoomId = 'exam-hall'; side.examRoomId = 'exam-side'
    const rows = seatRows(d, plan.plan, schedules)
    assert.ok(Array.isArray(rows))
    if (!Array.isArray(rows)) return
    assert.equal(rows.length, 43)
    assert.ok(rows.every(r => r.seat_ref.startsWith('BLK-') && r.start_time === '09:30'))
    const back = planFromSaved(d, {...data, seats: rows}, 'Term 1', session)
    assert.equal(back.lost, 0)
    const key = (p: {studentId: string; benchId: string; seat: number}) => p.studentId + '@' + p.benchId + '#' + p.seat
    assert.deepEqual(back.plan.map(key).sort(), plan.plan.map(key).sort())
  })
}

// ---- workspace: rules, publication data, class allotment, openings, reports ----
{
  const fresh = () => {
    const d = newDesign('Rules'), b = makeBuilding(d, 0, 0, 60, 14, 1); d.buildings.push(b)
    const rooms = ['101', '102', '103'].map((n, i) => { const r = makeRoom(d, b, b.floors[0].id, n, 'classroom', -16 + i * 14, 0, 10, 9); r.examAvailable = true; r.examRoomId = 'exam-' + n; d.rooms.push(r); return r })
    autoBenches(d, rooms.map(r => r.id), 'bench2', 'exam', null)
    return {d, rooms}
  }
  const kids = (std: string, n: number): StudentInfo[] => Array.from({length: n}, (_, i) => ({person_id: std + '-' + (i + 1), full_name: std + ' ' + (i + 1), roll: String(i + 1), standard: std, section: 'A', admission: 'ADM' + std + (i + 1)} as StudentInfo))
  const all = [...kids('S1', 12), ...kids('S2', 11), ...kids('S3', 10)]
  const paper = (std: string, over: Partial<ExamSchedule> = {}): ExamSchedule => ({id: 'p-' + std, academic_year: '2026-2027', exam_name: 'Mid', standard_name: std, section_name: 'A', subject_name: 'Maths', exam_date: '2026-12-28', start_time: '09:30:00', end_time: '12:30:00', ...over} as ExamSchedule)
  const schedules = ['S1', 'S2', 'S3'].map(x => paper(x)), session = sessionKey(schedules[0])
  const data = {schedules, students: new Map(all.map(x => [x.person_id, x])), seats: [], duties: [], teachers: ['T1', 'T2'].map(person_id => ({person_id, full_name: person_id})), publications: null} as unknown as ExamData
  const cohorts = sessionCohorts(data, 'Mid', session)
  test('rule: at most one student per bench', () => {
    const {d, rooms} = fresh(), res = seatWithRules(d, rooms.map(r => r.id), cohorts, {...DEFAULT_RULES, maxPerBench: 1})
    assert.equal(res.plan.length, 33); assert.equal(new Set(res.plan.map(p => p.benchId)).size, 33)
  })
  test('rule: spacing keeps the asked distance between any two students', () => {
    const {d, rooms} = fresh(), res = seatWithRules(d, rooms.map(r => r.id), cohorts, {...DEFAULT_RULES, rule: 'none', minSpacing: 1.5})
    const spots = new Map(seatSpots(d, rooms).map(s => [s.benchId + '#' + s.seat, s])), at = res.plan.map(p => spots.get(p.benchId + '#' + p.seat)!)
    at.forEach((a, i) => at.slice(i + 1).forEach(b => { if (a.roomId === b.roomId) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 1.5 - 0.011, 'students closer than 1.5 m') }))
    assert.ok(seatsUnderRules(d, rooms[0], {maxPerBench: 0, minSpacing: 1.5}) < usableSeats(d, rooms[0]))
  })
  test('rule: one standard per room', () => {
    const {d, rooms} = fresh(), res = seatWithRules(d, rooms.map(r => r.id), cohorts, {...DEFAULT_RULES, rule: 'none', roomPolicy: 'standard'})
    assert.equal(res.unseated, 0)
    rooms.forEach(r => assert.ok(new Set(res.plan.filter(p => p.roomId === r.id).map(p => p.scheduleId)).size <= 1))
  })
  test('reserved seats stay free and are not counted', () => {
    const {d, rooms} = fresh(), bench = d.objects.find(o => o.roomId === rooms[0].id && o.asset === 'bench2')!, before = usableSeats(d, rooms[0])
    bench.reservedSeats = [1]
    assert.equal(usableSeats(d, rooms[0]), before - 1)
    assert.ok(!seatWithRules(d, rooms.map(r => r.id), cohorts, 'none').plan.some(p => p.benchId === bench.id && p.seat === 1))
  })
  test('overlapping benches are found, skipped and refused on save', () => {
    const {d, rooms} = fresh(), benches = d.objects.filter(o => o.roomId === rooms[0].id && o.asset === 'bench2')
    benches[1].x = benches[0].x + 0.2; benches[1].z = benches[0].z
    assert.ok(misplacedBenches(d, rooms[0]).size > 0)
    const bad = [...misplacedBenches(d, rooms[0])][0], res = seatWithRules(d, rooms.map(r => r.id), cohorts, 'none')
    assert.ok(!res.plan.some(p => p.benchId === bad))
    assert.equal(typeof seatRows(d, [{roomId: rooms[0].id, benchId: bad, seat: 1, studentId: 'S1-1', scheduleId: 'p-S1'}], schedules), 'string')
  })
  test('a room used by another exam at an overlapping time is busy', () => {
    const {d, rooms} = fresh()
    const seat = {exam_schedule_id: 'other', student_person_id: 'x', room_id: 'exam-101', bench_number: 1, seat_number: 1, exam_date: '2026-12-28', start_time: '11:00:00', end_time: '13:00:00'}
    const other = paper('S9', {id: 'other', exam_name: 'Practical', start_time: '11:00:00', end_time: '13:00:00'})
    assert.deepEqual([...busyRooms(d, {...data, schedules: [...schedules, other], seats: [seat]} as unknown as ExamData, 'Mid', session).keys()], [rooms[0].id])
    const later = {...seat, start_time: '14:00:00', end_time: '16:00:00'}
    assert.equal(busyRooms(d, {...data, schedules: [...schedules, {...other, start_time: '14:00:00', end_time: '16:00:00'}], seats: [later]} as unknown as ExamData, 'Mid', session).size, 0)
  })
  test('invigilators: no teacher in two rooms at once, saved duty roles are carried over', () => {
    const {d, rooms} = fresh(), st = {data, exam: 'Mid', session, duties: {}}, duties = assignInvigilators(st, rooms), given = Object.values(duties).filter(Boolean)
    assert.equal(given.length, 2); assert.equal(new Set(given).size, 2)
    const old = {room_id: 'exam-101', exam_date: '2026-12-28', start_time: '09:30:00', end_time: '12:30:00', exam_name: 'Mid', invigilator_person_id: 'T2', standard_coordinator_person_id: null, exam_supervisor_person_id: 'SUP', rounds_staff_person_id: null, cleaner_person_id: null}
    const rows = dutyRows(d, {...st, data: {...data, duties: [old]} as unknown as ExamData, duties: {[rooms[0].id]: 'T1'}}, [rooms[0].id])
    assert.equal(rows[0].invigilator_person_id, 'T1'); assert.equal(rows[0].exam_supervisor_person_id, 'SUP')
  })
  test('reports list every bench seat, whatever the bench size', () => {
    const {d, rooms} = fresh(), big = d.objects.find(o => o.roomId === rooms[0].id && o.asset === 'bench2')!
    d.objects = d.objects.filter(o => o === big || o.roomId !== rooms[0].id || o.asset !== 'bench2'); big.seats = 5; big.asset = 'bench3'; big.width = 2.85
    const res = seatWithRules(d, rooms.map(r => r.id), cohorts, 'none'), rep = roomReports(d, seatRecords(d, res.plan, data), () => 'T1')
    const r0 = rep.find(r => r.room.id === rooms[0].id)!
    assert.equal(r0.perBench, 5); assert.equal(r0.lines[0].students.length, 5)
    assert.equal(rep.reduce((n, r) => n + r.lines.flatMap(l => l.students).filter(Boolean).length, 0), res.plan.length)
  })
  test('class allotment: fitting rooms, seats, swap, move and release', () => {
    const {d, rooms} = fresh(), s1 = all.filter(s => s.standard === 'S1')
    const cap = classCapacity(d, rooms[0]); assert.ok(cap >= 12)
    assert.ok(!roomChoices(d, cap + 100).some(c => c.fits))
    allotRoom(d, rooms[0].id, 'S1', 'A', s1); arrangeClass(d, rooms[0], s1)
    let plan = classPlan(d, rooms[0], s1); assert.equal(plan.length, 12); assert.equal(new Set(plan.map(p => p.benchId + '#' + p.seat)).size, 12)
    const [a, b] = plan; placeInClass(d, plan, a.studentId, b.benchId, b.seat); plan = classPlan(d, rooms[0], s1)
    const now = plan.find(p => p.studentId === a.studentId)!, other = plan.find(p => p.studentId === b.studentId)!
    assert.deepEqual([now.benchId, now.seat, other.benchId, other.seat], [b.benchId, b.seat, a.benchId, a.seat])
    allotRoom(d, rooms[1].id, 'S1', 'A', s1)
    assert.equal(rooms[0].standard, ''); assert.equal(rooms[1].standard, 'S1')
    releaseRoom(d, rooms[1].id); assert.equal(rooms[1].standard, '')
    const list = sectionList(d, ['S1', 'S2', 'S3'].map(name => ({name, sections: ['A']})), all)
    assert.equal(autoAllot(d, list).done, 3); assert.equal(new Set(d.rooms.map(r => r.standard)).size, 3)
  })
  test('built-in doors and windows become objects that cut the same holes', () => {
    const {d, rooms} = fresh(), r = rooms[0], holes = () => SIDES.map(s => roomSideHoles(r, s, openingsOnFloor(d, r.floorId)).map(h => [+h.u0.toFixed(1), +h.u1.toFixed(1)]))
    const before = holes(); assert.ok(before.flat().length > 1)
    assert.ok(makeOpeningsEditable(d, r) > 1); assert.equal(r.doorSide, 'none'); assert.deepEqual(holes(), before)
    const door = d.objects.find(o => o.asset === 'door' && o.roomId === r.id)!, gap = r.z + r.depth / 2 - door.z
    resizeRoom(d, r, {x: r.x, z: r.z, width: r.width, depth: r.depth + 2})
    assert.ok(Math.abs(r.z + r.depth / 2 - door.z - gap) < 0.02, 'door stays in its wall')
  })
  test('Seat Allotment offers only rooms drawn in the plan, exactly as drawn', () => {
    const {d, rooms} = fresh()
    const row = (r: typeof rooms[number]) => { const layout = benchLayout(d, r); return JSON.parse(JSON.stringify({id: r.examRoomId, room_name: 'BLK-A-GF-' + r.number, capacity: 1, is_active: true, bench_layout: layout, design_meta: roomMeta(d, r, layout)})) }
    const old = {id: 'old-190', room_name: '190', capacity: 40, is_active: true, bench_layout: [{benchNumber: 1, capacity: 2, xm: 0, zm: 0}]}
    const rows = [...rooms.map(row), old]
    const ok = planRooms(d, rows)
    assert.deepEqual(ok.rooms.map(r => r.id), ['exam-101', 'exam-102', 'exam-103']); assert.equal(ok.pending.size, 0)
    assert.equal(ok.rooms[0].benches.length, d.objects.filter(o => o.roomId === rooms[0].id && o.asset === 'bench2').length)
    // a bench moved or reserved after the last Save holds the room back until the plan is saved again
    d.objects.find(o => o.roomId === rooms[0].id && o.asset === 'bench2')!.x += 0.5
    d.objects.find(o => o.roomId === rooms[1].id && o.asset === 'bench2')!.reservedSeats = [1]
    assert.deepEqual([...planRooms(d, rows).pending], ['exam-101', 'exam-102'])
    // removed from the plan, or closed for exams
    d.rooms = d.rooms.filter(r => r !== rooms[0]); rooms[1].examAvailable = false
    assert.deepEqual(planRooms(d, rows).rooms.map(r => r.id), ['exam-103'])
    assert.deepEqual(planRooms(undefined, rows), {rooms: [], pending: new Set(), drawn: false})
  })
  test('Excel: sheet names are valid and unique', () => {
    assert.deepEqual(sheetNames(['A/B', 'A B', '']), ['A B', 'A B (2)', 'Sheet 3'])
    assert.ok(buildWorkbook([{name: 'x', rows: [['a', 1]], header: 0}]).size > 500)
  })
}

test('printed matrix has the rows, columns and seat order of the real room', () => {
  const meta = (front: string) => ({widthM: 12, depthM: 12, front})
  // 3 rows of 4 benches with one gap, as the front of the room sees them
  const spots = [0, 1, 2].flatMap(r => [0, 1, 2, 3].map(c => ({r, c}))).filter(x => !(x.r === 1 && x.c === 2))
  const turn: Record<string, [(u: number, v: number) => [number, number], number]> = {north: [(u, v) => [u, v], 0], south: [(u, v) => [-u, -v], 180], east: [(u, v) => [-v, u], 270], west: [(u, v) => [v, -u], 90]}
  for (const [front, [at, rotation]] of Object.entries(turn)) {
    const room = parseRoom({id: 'r', room_name: 'R', capacity: 0, design_meta: meta(front), bench_layout: spots.map((x, i) => { const [xm, zm] = at(x.c * 2 - 3, x.r * 1.4 - 1); return bench(i + 1, xm, zm, 3, {rotation}) })})
    const grid = benchGrid(room)
    assert.deepEqual([grid.rows, grid.cols], [3, 4], front)
    spots.forEach((x, i) => assert.deepEqual(grid.at.get(i + 1), {row: x.r, col: x.c}, front + ' bench ' + (i + 1)))
    const across = seatsAcross(room, room.benches[0]).map(s => toView(room.meta.front, s.xm, s.zm).u)
    assert.deepEqual(across, [...across].sort((a, b) => a - b), front + ' seats run left to right')
  }
  // staggered benches still get a cell each
  const loose = parseRoom({id: 'r', room_name: 'R', capacity: 0, design_meta: meta('north'), bench_layout: [bench(1, -3, -2, 2), bench(2, 0.4, -2.1, 2), bench(3, -2.2, 0, 1), bench(4, 1.5, 0.2, 1), bench(5, 3, 2, 2, {rotation: 60})]})
  const cells = [...benchGrid(loose).at.values()].map(p => p.row + '|' + p.col)
  assert.equal(new Set(cells).size, 5)
})

console.log('\n' + passed + ' tests passed (with School Design round-trip)')
