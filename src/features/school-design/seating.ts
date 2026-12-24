// 3D Exam Seating: benches and students for one exam session, worked out on the School Design.
// Benches are real design objects (auto laid out or placed by hand); students are seated on them
// automatically (mixing engine from Seat Allotment) or by hand. Pure functions plus a small store,
// so the logic can be tested without a browser.

import {create} from 'zustand'
import {allocateSession, spacedSeats, type AllocOptions, type AllocResult, type CohortIn, type MixRule} from '../exam-seating/engine'
import {parseRoom, seatCode, type SeatingRoom} from '../exam-seating/model'
import {assetOf, isSeatingBench} from './assets'
import {makeObject} from './defaults'
import {benchAvailableSeats, benchCapacity, benchLayout, isTeachingBoard, misplacedBenches, roomBenchesOf, roomFront, roomMeta, type DutyRow, type ExamData, type ExamSchedule, type StudentInfo} from './examSync'
import {floorElevation, levelOf, roomCode, roomTypeCanHostExams} from './geometry'
import type {DesignObject, Room, SchoolDesign, Side} from './types'

export type BenchAsset = 'bench2' | 'bench3' | 'desk_single' | 'exam_chair_desk'
export const BENCH_ASSETS: {key: BenchAsset; label: string}[] = [
  {key: 'bench2', label: 'Two-seat bench'}, {key: 'bench3', label: 'Three-seat bench'},
  {key: 'desk_single', label: 'Single desk'}, {key: 'exam_chair_desk', label: 'Exam chair with pad'},
]
export type Spacing = 'normal' | 'exam'
export const SPACING: Record<Spacing, {aisle: number; rowGap: number; label: string}> = {
  normal: {aisle: 0.6, rowGap: 0.45, label: 'Classroom spacing'},
  exam: {aisle: 1.0, rowGap: 0.8, label: 'Wide exam spacing'},
}

/** One student on one seat. roomId and benchId are School Design ids (room and bench object). */
export interface PlanSeat { scheduleId: string; studentId: string; roomId: string; benchId: string; seat: number }

// ---------- sessions and the student dataset ----------

export const sessionKey = (s: {exam_date: string; start_time: string | null; end_time: string | null}) => [s.exam_date, (s.start_time ?? '').slice(0, 5), (s.end_time ?? '').slice(0, 5)].join('|')
export const sessionLabel = (key: string) => {
  const [date, start, end] = key.split('|')
  const d = new Date(date + 'T00:00:00')
  return (isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'})) + (start ? ' · ' + start + (end ? '–' + end : '') : '')
}

/** Exam names, upcoming ones and ones with saved seats first. */
export function examNames(data: ExamData, today = new Date().toISOString().slice(0, 10)): string[] {
  const withSeats = new Set(data.seats.map(s => s.exam_schedule_id))
  const score = new Map<string, number>()
  data.schedules.forEach(s => score.set(s.exam_name, Math.max(score.get(s.exam_name) ?? 0, withSeats.has(s.id) ? 2 : s.exam_date >= today ? 1 : 0)))
  return [...score.keys()].sort((a, b) => score.get(b)! - score.get(a)! || a.localeCompare(b))
}

/** Every date and time slot the exam is scheduled in. */
export function sessionsFor(data: ExamData, exam: string): string[] {
  return [...new Set(data.schedules.filter(s => s.exam_name === exam).map(sessionKey))].sort()
}

const norm = (v: string) => v.trim().toLowerCase().replace(/^(std|standard|class)\.?\s*/, '')

export interface SessionCohort { schedule: ExamSchedule; students: StudentInfo[] }
/** The papers written in a session and the enrolled students who write each one. */
export function sessionCohorts(data: ExamData, exam: string, session: string): SessionCohort[] {
  const all = [...data.students.values()]
  return data.schedules.filter(s => s.exam_name === exam && sessionKey(s) === session).map(schedule => ({
    schedule,
    students: all.filter(st => norm(st.standard) === norm(schedule.standard_name) && norm(st.section) === norm(schedule.section_name))
      .sort((a, b) => a.roll.localeCompare(b.roll, undefined, {numeric: true}) || a.full_name.localeCompare(b.full_name)),
  })).sort((a, b) => norm(a.schedule.standard_name).localeCompare(norm(b.schedule.standard_name), undefined, {numeric: true}) || a.schedule.section_name.localeCompare(b.schedule.section_name))
}

/**
 * Seats to lay out for a session. On shared benches the largest group (per mixing rule) needs a bench each,
 * otherwise two of its students must share one; the spare seats stay empty.
 */
export function seatsNeeded(cohorts: SessionCohort[], rule: MixRule, perBench: number): number {
  const total = cohorts.reduce((n, c) => n + c.students.length, 0)
  if (rule === 'none' || perBench <= 1) return total
  const groups = new Map<string, number>()
  cohorts.forEach(c => { const k = rule === 'subject' ? c.schedule.subject_name : rule === 'standard' ? norm(c.schedule.standard_name) : norm(c.schedule.standard_name) + '|' + norm(c.schedule.section_name); groups.set(k, (groups.get(k) ?? 0) + c.students.length) })
  return Math.max(total, Math.max(0, ...groups.values()) * perBench)
}

// ---------- rooms and seats in the design ----------

/** Rooms that can host an exam (classrooms, halls, labs…), in building, floor, room order. */
export function examCapableRooms(d: SchoolDesign): Room[] {
  const order = new Map(d.buildings.map((b, i) => [b.id, i]))
  return d.rooms.filter(r => roomTypeCanHostExams(r.type))
    .sort((a, b) => (order.get(a.buildingId) ?? 0) - (order.get(b.buildingId) ?? 0) || levelOf(d, a) - levelOf(d, b) || a.number.localeCompare(b.number, undefined, {numeric: true}))
}

/** The room as the seating engine sees it (same records the Save sync writes to Seat Allotment). */
export function seatingRoomOf(d: SchoolDesign, room: Room): SeatingRoom {
  const layout = benchLayout(d, room)
  return parseRoom({id: room.id, room_name: roomCode(d, room), capacity: 0, bench_layout: layout, design_meta: roomMeta(d, room, layout)})
}

export interface SeatSpot { roomId: string; benchId: string; seat: number; x: number; y: number; z: number; available: boolean; reserved: boolean }
/** Every seat of every bench in the rooms, in world metres. */
export function seatSpots(d: SchoolDesign, rooms: Room[]): SeatSpot[] {
  const out: SeatSpot[] = []
  for (const room of rooms) {
    const b = d.buildings.find(x => x.id === room.buildingId)
    const y = floorElevation(b, room.floorId)
    for (const entry of benchLayout(d, room)) for (const s of entry.seats) out.push({roomId: room.id, benchId: entry.objectId, seat: s.seat, x: room.x + s.xm, y, z: room.z + s.zm, available: s.available, reserved: !!s.reserved})
  }
  return out
}

export const usableSeats = (d: SchoolDesign, room: Room) => roomBenchesOf(d, room.id).reduce((n, b) => n + benchAvailableSeats(b), 0)

// ---------- automatic bench layout ----------

const FRONT_ROT: Record<Side, number> = {north: 0, south: 180, east: 270, west: 90}

/** Bench grid for a room facing its front wall: front rows first, centred columns, aisles between columns. */
export function benchGridFacing(room: Room, front: Side, asset: BenchAsset, spacing: Spacing, maxBenches = Infinity): DesignObject[] {
  const a = assetOf(asset)
  const {aisle, rowGap} = SPACING[spacing]
  const across = front === 'north' || front === 'south' ? room.width : room.depth
  const deep = front === 'north' || front === 'south' ? room.depth : room.width
  const frontZone = 2.0, side = 0.6, back = 0.6
  const cols = Math.max(0, Math.floor((across - side * 2 + aisle) / (a.w + aisle)))
  const rows = Math.max(0, Math.floor((deep - frontZone - back + rowGap) / (a.d + rowGap)))
  const totalW = cols * a.w + Math.max(0, cols - 1) * aisle
  const at = (u: number, v: number) => {
    switch (front) {
      case 'south': return {x: room.x - u, z: room.z + room.depth / 2 - v}
      case 'east': return {x: room.x + room.width / 2 - v, z: room.z + u}
      case 'west': return {x: room.x - room.width / 2 + v, z: room.z - u}
      default: return {x: room.x + u, z: room.z - room.depth / 2 + v}
    }
  }
  const out: DesignObject[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (out.length >= maxBenches) return out
    const p = at(-totalW / 2 + a.w / 2 + c * (a.w + aisle), frontZone + a.d / 2 + r * (a.d + rowGap))
    out.push(makeObject(asset, round(p.x), round(p.z), {name: a.label + ' R' + (r + 1) + 'C' + (c + 1), rotation: FRONT_ROT[front], buildingId: room.buildingId, floorId: room.floorId, roomId: room.id, seats: a.seats}))
  }
  return out
}
const round = (v: number) => Math.round(v * 1000) / 1000

/** Seats a full auto layout of the room would give. */
export const gridSeats = (room: Room, front: Side, asset: BenchAsset, spacing: Spacing) => benchGridFacing(room, front, asset, spacing).length * (assetOf(asset).seats ?? 1)

export interface AutoBenchResult { rooms: number; benches: number; seats: number; short: number }
/**
 * Lays out an even exam bench grid in the chosen rooms, replacing benches they have (mutates the draft design).
 * With `needed`, rooms are filled front-first only until that many seats exist; rooms not needed are left as they are.
 * A room without a board gets a blackboard on its north wall, so the students' front is clear.
 */
export function autoBenches(d: SchoolDesign, roomIds: string[], asset: BenchAsset, spacing: Spacing, needed: number | null): AutoBenchResult {
  const res: AutoBenchResult = {rooms: 0, benches: 0, seats: 0, short: 0}
  const perBench = assetOf(asset).seats ?? 1
  let remaining = needed ?? Infinity
  for (const id of roomIds) {
    const room = d.rooms.find(r => r.id === id)
    if (!room || remaining <= 0) continue
    if (!d.objects.some(o => o.roomId === room.id && isTeachingBoard(o.asset)))
      d.objects.push(makeObject('blackboard', room.x, round(room.z - room.depth / 2 + 0.12), {buildingId: room.buildingId, floorId: room.floorId, roomId: room.id, width: Math.min(3.6, room.width * 0.5)}))
    const front = roomFront(d, room)
    const limit = Number.isFinite(remaining) ? Math.ceil(remaining / perBench) : Infinity
    const benches = benchGridFacing(room, front, asset, spacing, limit)
    d.objects = d.objects.filter(o => !(o.roomId === room.id && isSeatingBench(o.asset)))
    d.objects.push(...benches)
    room.examAvailable = true
    if (room.templateId) room.customized = true
    res.rooms++; res.benches += benches.length; res.seats += benches.length * perBench
    remaining -= benches.length * perBench
  }
  if (Number.isFinite(remaining) && remaining > 0) res.short = remaining
  return res
}

// ---------- seating students ----------

/** Bench number → bench object id for a room, from the same layout the sync writes. */
const benchIdsByNumber = (d: SchoolDesign, room: Room) => new Map(benchLayout(d, room).map(b => [b.benchNumber, b.objectId]))

/** Which groups may share a room. */
export type RoomPolicy = 'mixed' | 'standard' | 'section'
export interface SeatRules { rule: MixRule; roomPolicy: RoomPolicy; maxPerBench: number; minSpacing: number }
export const DEFAULT_RULES: SeatRules = {rule: 'standard', roomPolicy: 'mixed', maxPerBench: 0, minSpacing: 0}

/** Room as the engine may use it: benches that overlap another bench or cross a wall are left out. */
function safeRoomOf(d: SchoolDesign, room: Room): {room: SeatingRoom; skipped: number} {
  const bad = misplacedBenches(d, room), parsed = seatingRoomOf(d, room)
  return {room: {...parsed, benches: parsed.benches.filter(b => !b.objectId || !bad.has(b.objectId))}, skipped: bad.size}
}
/** Seats the rules leave usable in a room. */
export const seatsUnderRules = (d: SchoolDesign, room: Room, rules: Pick<SeatRules, 'maxPerBench' | 'minSpacing'>) => spacedSeats(safeRoomOf(d, room).room, rules).length

export interface AutoSeatResult { plan: PlanSeat[]; unseated: number; capacity: number; sameBench: number; skippedBenches: number }
/** Seats every student of the session on the chosen rooms' real seats, keeping the mixing rule. */
export function autoSeat(d: SchoolDesign, roomIds: string[], cohorts: SessionCohort[], rules: MixRule | SeatRules): AutoSeatResult {
  const r: SeatRules = typeof rules === 'string' ? {...DEFAULT_RULES, rule: rules} : rules
  const rooms = roomIds.map(id => d.rooms.find(x => x.id === id)).filter((x): x is Room => !!x)
  const safe = rooms.map(x => safeRoomOf(d, x))
  const seatingRooms = safe.map(x => x.room)
  const input: CohortIn[] = cohorts.filter(c => c.students.length).map(c => ({key: c.schedule.id, subject: c.schedule.subject_name, standard: c.schedule.standard_name, section: c.schedule.section_name,
    students: c.students.map(s => ({id: s.person_id, name: s.full_name, roll: s.roll}))}))
  const opts: AllocOptions = {rule: r.rule, neighbourDistance: 0.9, useSpareSeats: true, maxPerBench: r.maxPerBench, minSpacing: r.minSpacing}
  const seatsIn = new Map(seatingRooms.map(x => [x.id, spacedSeats(x, opts).length]))
  const capacity = [...seatsIn.values()].reduce((a, b) => a + b, 0)
  const parts: AllocResult[] = []
  if (r.roomPolicy === 'mixed') parts.push(allocateSession(seatingRooms, input, opts))
  else {
    // one standard (or section) per room: biggest group first, in the smallest free room that holds it, else the largest ones
    const groups = new Map<string, CohortIn[]>()
    input.forEach(c => { const k = norm(c.standard) + (r.roomPolicy === 'section' ? '|' + norm(c.section) : ''); groups.set(k, [...(groups.get(k) ?? []), c]) })
    const size = (list: CohortIn[]) => list.reduce((n, c) => n + c.students.length, 0)
    const free = [...seatingRooms]
    for (const list of [...groups.values()].sort((a, b) => size(b) - size(a))) {
      const mine: SeatingRoom[] = []
      let need = size(list)
      while (need > 0 && free.length) {
        const by = free.map(x => ({x, n: seatsIn.get(x.id)!})).filter(q => q.n > 0)
        if (!by.length) break
        const pick = by.filter(q => q.n >= need).sort((a, b) => a.n - b.n)[0] ?? by.sort((a, b) => b.n - a.n)[0]
        mine.push(pick.x); free.splice(free.indexOf(pick.x), 1); need -= pick.n
      }
      parts.push(allocateSession(mine, list, opts))
    }
  }
  const ids = new Map(rooms.map(x => [x.id, benchIdsByNumber(d, x)]))
  const plan = parts.flatMap(p => p.allocations).map(a => ({scheduleId: a.cohortKey, studentId: a.studentId, roomId: a.roomId, benchId: ids.get(a.roomId)?.get(a.benchNumber) ?? '', seat: a.seat})).filter(p => p.benchId)
  return {plan, unseated: parts.reduce((n, p) => n + p.unseated.length, 0), capacity, sameBench: parts.reduce((n, p) => n + p.conflicts.filter(c => c.sameBench).length, 0), skippedBenches: safe.reduce((n, x) => n + x.skipped, 0)}
}

const mins = (t: string | null) => { const [h, m] = (t ?? '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null }
const clash = (a: {start_time: string | null; end_time: string | null}, b: {start_time: string | null; end_time: string | null}) => {
  const a0 = mins(a.start_time), a1 = mins(a.end_time), b0 = mins(b.start_time), b1 = mins(b.end_time)
  return a0 === null || a1 === null || b0 === null || b1 === null || (a0 < b1 && b0 < a1)
}
/** Design rooms another paper already uses at an overlapping time: room id -> what uses it. */
export function busyRooms(d: SchoolDesign, data: ExamData, exam: string, session: string): Map<string, string> {
  const mine = data.schedules.filter(s => s.exam_name === exam && sessionKey(s) === session)
  const out = new Map<string, string>()
  if (!mine.length) return out
  const ids = new Set(mine.map(s => s.id)), rooms = new Map(d.rooms.filter(r => r.examRoomId).map(r => [r.examRoomId!, r.id])), names = new Map(data.schedules.map(s => [s.id, s.exam_name]))
  for (const s of data.seats) if (!ids.has(s.exam_schedule_id) && s.exam_date === mine[0].exam_date && clash(s, mine[0]) && rooms.has(s.room_id)) out.set(rooms.get(s.room_id)!, names.get(s.exam_schedule_id) ?? 'another exam')
  return out
}

/** Saved seat rows of the session, placed on the design's benches. Rows whose room or bench is not in the design are counted, not kept. */
export function planFromSaved(d: SchoolDesign, data: ExamData, exam: string, session: string): {plan: PlanSeat[]; lost: number} {
  const ids = new Set(data.schedules.filter(s => s.exam_name === exam && sessionKey(s) === session).map(s => s.id))
  const rooms = new Map(d.rooms.filter(r => r.examRoomId).map(r => [r.examRoomId!, r]))
  const benchMaps = new Map<string, Map<number, string>>()
  const plan: PlanSeat[] = []
  let lost = 0
  for (const row of data.seats.filter(s => ids.has(s.exam_schedule_id))) {
    const room = rooms.get(row.room_id)
    if (!room) { lost++; continue }
    if (!benchMaps.has(room.id)) benchMaps.set(room.id, benchIdsByNumber(d, room))
    const benchId = benchMaps.get(room.id)!.get(row.bench_number)
    if (!benchId) { lost++; continue }
    plan.push({scheduleId: row.exam_schedule_id, studentId: row.student_person_id, roomId: room.id, benchId, seat: row.seat_number})
  }
  return {plan: cleanPlan(d, plan), lost}
}

/** Drops seats whose bench was deleted, shrunk or marked unavailable, and any second use of a seat or student. */
export function cleanPlan(d: SchoolDesign, plan: PlanSeat[]): PlanSeat[] {
  const benches = new Map(d.objects.filter(o => isSeatingBench(o.asset)).map(o => [o.id, o]))
  const seats = new Set<string>(), students = new Set<string>()
  const out: PlanSeat[] = []
  for (const p of plan) {
    const b = benches.get(p.benchId)
    if (!b?.roomId || b.unavailable || p.seat < 1 || p.seat > benchCapacity(b) || (b.unavailableSeats ?? []).includes(p.seat)) continue
    const sk = p.benchId + '#' + p.seat
    if (seats.has(sk) || students.has(p.studentId)) continue
    seats.add(sk); students.add(p.studentId)
    // a bench dragged into another room takes its students with it
    out.push(b.roomId === p.roomId ? p : {...p, roomId: b.roomId})
  }
  return out
}

/**
 * Puts a student on a seat. A student already on the seat swaps to the moving student's old seat
 * (or becomes unseated when the moving student had none).
 */
export function placeStudent(plan: PlanSeat[], student: {studentId: string; scheduleId: string}, target: {roomId: string; benchId: string; seat: number}): PlanSeat[] {
  const from = plan.find(p => p.studentId === student.studentId)
  const occupant = plan.find(p => p.benchId === target.benchId && p.seat === target.seat)
  if (occupant && occupant.studentId === student.studentId) return plan
  const next = plan.filter(p => p.studentId !== student.studentId && p !== occupant)
  next.push({scheduleId: student.scheduleId, studentId: student.studentId, roomId: target.roomId, benchId: target.benchId, seat: target.seat})
  if (occupant && from) next.push({...occupant, roomId: from.roomId, benchId: from.benchId, seat: from.seat})
  return next
}

export const unseat = (plan: PlanSeat[], studentId: string) => plan.filter(p => p.studentId !== studentId)

// ---------- saving ----------

export interface SeatRow { exam_schedule_id: string; student_person_id: string; room_id: string; exam_date: string; start_time: string | null; end_time: string | null; bench_number: number; seat_number: number; bench_label: string; seat_label: string; seat_ref: string }
/**
 * Rows for save_school_exam_seat_plan. Needs rooms linked to exam rooms (run the room sync first).
 * Returns the rows, or the first problem that stops the save.
 */
export function seatRows(d: SchoolDesign, plan: PlanSeat[], schedules: ExamSchedule[]): SeatRow[] | string {
  const bySchedule = new Map(schedules.map(s => [s.id, s]))
  const layouts = new Map<string, {room: SeatingRoom; byObject: Map<string, ReturnType<typeof benchLayout>[number]>}>()
  const rows: SeatRow[] = []
  const bad = new Map<string, Set<string>>()
  for (const p of plan) {
    const room = d.rooms.find(r => r.id === p.roomId)
    if (room && !bad.has(room.id)) bad.set(room.id, misplacedBenches(d, room))
    if (room && bad.get(room.id)!.has(p.benchId)) return 'A bench in ' + roomCode(d, room) + ' overlaps another bench or a wall and has students on it. Move the bench or the students first.'
    if (!room?.examRoomId) return 'Room ' + (room ? roomCode(d, room) : '?') + ' is not linked to Seat Allotment yet. Save again.'
    if (!layouts.has(room.id)) layouts.set(room.id, {room: seatingRoomOf(d, room), byObject: new Map(benchLayout(d, room).map(b => [b.objectId, b]))})
    const {room: sr, byObject} = layouts.get(room.id)!
    const bench = byObject.get(p.benchId)
    const seat = bench?.seats.find(s => s.seat === p.seat)
    const sch = bySchedule.get(p.scheduleId)
    if (!bench || !seat || !sch) continue
    rows.push({exam_schedule_id: sch.id, student_person_id: p.studentId, room_id: room.examRoomId, exam_date: sch.exam_date, start_time: sch.start_time?.slice(0, 5) ?? null, end_time: sch.end_time?.slice(0, 5) ?? null,
      bench_number: bench.benchNumber, seat_number: seat.seat, bench_label: bench.label, seat_label: seat.label, seat_ref: seatCode(sr, bench, seat)})
  }
  return rows
}

// ---------- page state ----------

export interface SeatingState {
  data: ExamData | null
  loading: boolean
  error: string
  exam: string
  session: string
  /** design rooms used for this session, in fill order */
  roomIds: string[]
  plan: PlanSeat[]
  dirty: boolean
  /** student chosen for manual seating */
  picked: string | null
  /** room shown in the details panel */
  focusRoomId: string
  rules: SeatRules
  /** papers of the session that are not seated here */
  excluded: string[]
  /** invigilators changed on this page and not saved yet: design room id -> teacher id ('' = none) */
  duties: Record<string, string>
  /** text typed in the student search */
  search: string
  /** seat clicked last, shown in the details panel */
  seatSel: {benchId: string; seat: number} | null
  busy: '' | 'publish' | 'revise'
  benchAsset: BenchAsset
  spacing: Spacing
  benchMode: 'auto' | 'manual'
  studentMode: 'auto' | 'manual'
  set: (p: Partial<SeatingState>) => void
}
export const useSeating = create<SeatingState>(set => ({
  data: null, loading: false, error: '', exam: '', session: '', roomIds: [], plan: [], dirty: false, picked: null, focusRoomId: '',
  rules: DEFAULT_RULES, excluded: [], duties: {}, search: '', seatSel: null, busy: '', benchAsset: 'bench2', spacing: 'exam', benchMode: 'auto', studentMode: 'auto', set: p => set(p),
}))

/** Colour per paper (standard + section), so mixing is visible in 3D. */
const PALETTE = ['#2563EB', '#DC2626', '#059669', '#D97706', '#7C3AED', '#DB2777', '#0891B2', '#65A30D', '#9333EA', '#EA580C']
export const cohortColor = (cohorts: SessionCohort[], scheduleId: string) => PALETTE[Math.max(0, cohorts.findIndex(c => c.schedule.id === scheduleId)) % PALETTE.length]

/** Papers seated in the open session (unticked ones left out). */
export const activeCohorts = (st: Pick<SeatingState, 'data' | 'exam' | 'session' | 'excluded'>): SessionCohort[] =>
  st.data && st.exam && st.session ? sessionCohorts(st.data, st.exam, st.session).filter(c => !st.excluded.includes(c.schedule.id)) : []

/** Newest publication of the exam; seats are read-only while it is 'published'. */
export function publicationOf(st: Pick<SeatingState, 'data' | 'exam'>) {
  const year = st.data?.schedules.find(s => s.exam_name === st.exam)?.academic_year
  return st.data?.publications?.find(p => p.exam_name === st.exam && p.academic_year === year) ?? null
}
export const isPublished = (st: Pick<SeatingState, 'data' | 'exam'>) => publicationOf(st)?.status === 'published'

// ---------- invigilators ----------

const session3 = (key: string) => { const [date, start, end] = key.split('|'); return {exam_date: date, start_time: start || null, end_time: end || null} }
const savedDuty = (st: Pick<SeatingState, 'data' | 'exam' | 'session'>, examRoomId?: string) => {
  const s = session3(st.session)
  return examRoomId ? st.data?.duties?.find(x => x.room_id === examRoomId && x.exam_name === st.exam && x.exam_date === s.exam_date && (x.start_time ?? '').slice(0, 5) === (s.start_time ?? '')) : undefined
}
/** Teacher on duty in a room for the open session: the unsaved choice, else the saved one. */
export function invigilatorOf(st: Pick<SeatingState, 'data' | 'exam' | 'session' | 'duties'>, room: Room): string {
  return room.id in st.duties ? st.duties[room.id] : savedDuty(st, room.examRoomId)?.invigilator_person_id ?? ''
}
/** Teachers already on duty somewhere else at an overlapping time. */
export function busyTeachers(st: Pick<SeatingState, 'data' | 'exam' | 'session'>): Set<string> {
  const s = session3(st.session)
  return new Set((st.data?.duties ?? []).filter(x => x.exam_date === s.exam_date && clash(x, s) && !(x.exam_name === st.exam && (x.start_time ?? '').slice(0, 5) === (s.start_time ?? '')) && x.invigilator_person_id).map(x => x.invigilator_person_id!))
}
/** One free teacher per room, those with the fewest duties so far first. Rooms that already have someone keep them. */
export function assignInvigilators(st: Pick<SeatingState, 'data' | 'exam' | 'session' | 'duties'>, rooms: Room[]): Record<string, string> {
  const busy = busyTeachers(st), count = new Map<string, number>()
  st.data?.duties?.forEach(x => { if (x.invigilator_person_id) count.set(x.invigilator_person_id, (count.get(x.invigilator_person_id) ?? 0) + 1) })
  const next = {...st.duties}, taken = new Set(rooms.map(r => invigilatorOf(st, r)).filter(Boolean))
  const pool = (st.data?.teachers ?? []).filter(t => !busy.has(t.person_id) && !taken.has(t.person_id)).sort((a, b) => (count.get(a.person_id) ?? 0) - (count.get(b.person_id) ?? 0) || a.full_name.localeCompare(b.full_name))
  for (const r of rooms) if (!invigilatorOf(st, r) && pool.length) next[r.id] = pool.shift()!.person_id
  return next
}
/** Duty rows to save. The other people already on a duty row are kept. */
export function dutyRows(d: SchoolDesign, st: Pick<SeatingState, 'data' | 'exam' | 'session' | 'duties'>, roomIds: string[]): DutyRow[] {
  const s = session3(st.session)
  if (!s.start_time || !s.end_time) return []
  return roomIds.map(id => d.rooms.find(r => r.id === id)).filter((r): r is Room => !!r?.examRoomId && (r.id in st.duties || !!savedDuty(st, r.examRoomId))).map(r => {
    const old = savedDuty(st, r.examRoomId)
    return {room_id: r.examRoomId!, exam_date: s.exam_date, start_time: s.start_time!, end_time: s.end_time!, exam_name: st.exam, invigilator_person_id: invigilatorOf(st, r) || null,
      standard_coordinator_person_id: old?.standard_coordinator_person_id ?? null, exam_supervisor_person_id: old?.exam_supervisor_person_id ?? null, rounds_staff_person_id: old?.rounds_staff_person_id ?? null, cleaner_person_id: old?.cleaner_person_id ?? null}
  })
}

// ---------- rows for screens and reports ----------

export interface SeatRecord { studentId: string; name: string; admission: string; roll: string; standard: string; section: string; subject: string; roomId: string; room: string; roomName: string; benchId: string; bench: string; seat: number; scheduleId: string }
/** The plan with names: one record per seated student, in room, bench, seat order. */
export function seatRecords(d: SchoolDesign, plan: PlanSeat[], data: ExamData): SeatRecord[] {
  const schedules = new Map(data.schedules.map(s => [s.id, s])), rooms = new Map(d.rooms.map(r => [r.id, r])), labels = new Map<string, {label: string; order: number}>()
  for (const id of new Set(plan.map(p => p.roomId))) { const r = rooms.get(id); if (r) benchLayout(d, r).forEach(b => labels.set(b.objectId, {label: b.label, order: b.benchNumber})) }
  return plan.map(p => {
    const s = data.students.get(p.studentId), e = schedules.get(p.scheduleId), r = rooms.get(p.roomId)
    return {studentId: p.studentId, name: s?.full_name ?? p.studentId, admission: s?.admission ?? p.studentId, roll: s?.roll ?? '', standard: e?.standard_name ?? s?.standard ?? '', section: e?.section_name ?? s?.section ?? '', subject: e?.subject_name ?? '',
      roomId: p.roomId, room: r ? roomCode(d, r) : '', roomName: r?.name ?? '', benchId: p.benchId, bench: labels.get(p.benchId)?.label ?? '', seat: p.seat, scheduleId: p.scheduleId}
  }).sort((a, b) => a.room.localeCompare(b.room, undefined, {numeric: true}) || (labels.get(a.benchId)?.order ?? 0) - (labels.get(b.benchId)?.order ?? 0) || a.seat - b.seat)
}
/** Matches a search on name, admission number or roll. */
export const matchesStudent = (s: Pick<StudentInfo, 'full_name' | 'admission' | 'roll' | 'person_id'>, q: string) => {
  const t = q.trim().toLowerCase()
  return !!t && [s.full_name, s.admission ?? '', s.roll, s.person_id].some(v => v.toLowerCase().includes(t))
}
