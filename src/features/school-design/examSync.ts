import {supabase} from '../../lib/supabase'
import {isSeatingBench} from './assets'
import {floorCode, floorName, levelOf, roomCode, roomTypeCanHostExams, rotateXZ, seatOffsets} from './geometry'
import {footprintInside, footprintsOverlap, roomDoor} from './openings'
import type {DesignObject, Room, SchoolDesign, Side} from './types'

/**
 * Bench layout written to school_exam_rooms.bench_layout. This is the seat record Seat Allotment allocates from.
 * x / y keep the old pixel units (50 px = 1 m from the room's north-west corner) for older readers;
 * xm / zm / rotation / width / depth / seats are metres from the room centre.
 * benchNumber is stable: a bench keeps its number when it is moved, and new benches get the next free number.
 */
export interface BenchLayoutSeat { seat: number; label: string; xm: number; zm: number; available: boolean; reserved?: boolean }
export interface BenchLayoutEntry {
  benchNumber: number; label: string; capacity: number; available: boolean; row: number; column: number; x: number; y: number
  xm: number; zm: number; rotation: number; width: number; depth: number; asset: string; objectId: string; seats: BenchLayoutSeat[]
}

/** Facts about the room that seating charts, slips and seat references need. */
export interface ExamRoomMeta {
  source: 'school-design'; buildingName: string; buildingCode: string; floorLevel: number; floorName: string; floorCode: string
  roomNumber: string; roomName: string; roomType: string; widthM: number; depthM: number
  front: Side; doorSide?: Side; doorOffset?: number; benches: number; seats: number; unavailableSeats: number
}

export const roomBenchesOf = (d: SchoolDesign, roomId: string) =>
  sortBenches(d.objects.filter(o => o.roomId === roomId && isSeatingBench(o.asset)))
/** Front to back, then left to right (sorts in place). */
export const sortBenches = (benches: DesignObject[]) => benches.sort((a, b) => a.z - b.z || a.x - b.x)

/** Benches that cannot be trusted for seating: on top of another bench (the lower number wins) or through a wall. */
export function misplacedBenches(d: SchoolDesign, room: Room): Set<string> {
  const numbers = benchNumbersFor(d, room.id)
  const benches = roomBenchesOf(d, room.id).sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!)
  const bad = new Set<string>()
  benches.forEach((b, i) => { if (!footprintInside(b, room) || benches.slice(0, i).some(a => !bad.has(a.id) && footprintsOverlap(a, b))) bad.add(b.id) })
  return bad
}

/** Stable bench numbers for a room: existing numbers are kept (first one wins on duplicates), new benches get the next free number. */
export function benchNumbersFor(d: SchoolDesign, roomId: string): Map<string, number> {
  return numberBenches(roomBenchesOf(d, roomId))
}
/** The same for benches that are already sorted. */
export function numberBenches(benches: DesignObject[]): Map<string, number> {
  const out = new Map<string, number>()
  const used = new Set<number>()
  benches.forEach(b => { const n = Math.floor(Number(b.benchNumber)); if (n > 0 && !used.has(n)) { used.add(n); out.set(b.id, n) } })
  let next = 1
  benches.forEach(b => { if (out.has(b.id)) return; while (used.has(next)) next++; used.add(next); out.set(b.id, next) })
  return out
}

export const isTeachingBoard = (key: string) => key === 'blackboard' || key === 'whiteboard' || key === 'smartboard'

/** Side of the room the students face: the wall nearest a board in the room, otherwise north. */
export function roomFront(d: SchoolDesign, room: Room): Side {
  const board = d.objects.find(o => o.roomId === room.id && isTeachingBoard(o.asset))
  if (!board) return 'north'
  const gaps: [Side, number][] = [['north', board.z - (room.z - room.depth / 2)], ['south', room.z + room.depth / 2 - board.z], ['west', board.x - (room.x - room.width / 2)], ['east', room.x + room.width / 2 - board.x]]
  return gaps.sort((a, b) => a[1] - b[1])[0][0]
}

export function benchLayout(d: SchoolDesign, room: Room): BenchLayoutEntry[] {
  const benches = roomBenchesOf(d, room.id)
  const numbers = benchNumbersFor(d, room.id)
  // rows: benches whose z centres are within 0.4 m share a row (informational only; charts use xm / zm)
  const rows: number[] = []
  benches.forEach(b => { if (!rows.some(z => Math.abs(z - b.z) < 0.4)) rows.push(b.z) })
  rows.sort((a, b) => a - b)
  return benches.map(b => {
    const row = rows.findIndex(z => Math.abs(z - b.z) < 0.4)
    const column = benches.filter(o => Math.abs(o.z - b.z) < 0.4 && o.x < b.x).length
    const capacity = benchCapacity(b)
    const benchNumber = numbers.get(b.id)!
    const off = new Set(b.unavailableSeats ?? []), held = new Set(b.reservedSeats ?? [])
    const seats = seatOffsets({...b, seats: capacity}).map((o, s) => {
      const p = rotateXZ(o, 0.25, b.rotation)
      return {seat: s + 1, label: String(s + 1), xm: round(b.x - room.x + p.x), zm: round(b.z - room.z + p.z), available: !b.unavailable && !off.has(s + 1), ...(held.has(s + 1) && !b.unavailable && !off.has(s + 1) ? {reserved: true} : {})}
    })
    return {
      benchNumber, label: (b.benchLabel ?? '').trim() || String(benchNumber), capacity, available: !b.unavailable && seats.some(s => s.available),
      row: row + 1, column: column + 1,
      x: Math.round((b.x - (room.x - room.width / 2)) * 50), y: Math.round((b.z - (room.z - room.depth / 2)) * 50),
      xm: round(b.x - room.x), zm: round(b.z - room.z), rotation: b.rotation, width: round(b.width), depth: round(b.depth), asset: b.asset, objectId: b.id, seats,
    }
  }).sort((a, b) => a.benchNumber - b.benchNumber)
}
const round = (v: number) => Math.round(v * 100) / 100
export const MAX_BENCH_SEATS = 6
export const benchCapacity = (b: DesignObject) => b.asset === 'desk_single' || b.asset === 'exam_chair_desk' ? 1 : Math.min(MAX_BENCH_SEATS, Math.max(1, Math.floor(b.seats ?? (b.asset === 'bench3' ? 3 : 2))))
/** Seats on a bench that automatic seating can use (not unavailable, not reserved). */
export const benchAvailableSeats = (b: DesignObject) => b.unavailable ? 0 : Array.from({length: benchCapacity(b)}, (_, i) => i + 1).filter(n => !(b.unavailableSeats ?? []).includes(n) && !(b.reservedSeats ?? []).includes(n)).length

/** Exam seats in a room: the sum of available seats on its available benches (manual capacity only when no benches exist). */
export function roomCapacity(d: SchoolDesign, room: Room): number {
  const benches = roomBenchesOf(d, room.id)
  if (benches.length) return benches.reduce((s, b) => s + benchAvailableSeats(b), 0)
  return room.manualCapacity || 0
}

export function roomMeta(d: SchoolDesign, room: Room, layout: BenchLayoutEntry[]): ExamRoomMeta {
  const b = d.buildings.find(v => v.id === room.buildingId)
  const level = levelOf(d, room)
  const floor = b?.floors.find(f => f.id === room.floorId)
  const door = roomDoor(d, room)
  return {
    source: 'school-design', buildingName: b?.name ?? '', buildingCode: b?.code ?? '', floorLevel: level, floorName: floor?.name || floorName(level), floorCode: floorCode(level),
    roomNumber: room.number, roomName: room.name, roomType: room.type, widthM: round(room.width), depthM: round(room.depth),
    front: roomFront(d, room), ...(door ? {doorSide: door.side, doorOffset: round(door.offset)} : {}),
    benches: layout.length, seats: layout.reduce((s, x) => s + x.seats.filter(v => v.available && !v.reserved).length, 0),
    unavailableSeats: layout.reduce((s, x) => s + x.seats.filter(v => !v.available).length, 0),
  }
}

export const examRoomType = (room: Room) => room.type === 'laboratory' ? 'lab' : room.type === 'computer_lab' ? 'computer_lab' : 'classroom'

export interface SyncReport { inserted: number; updated: number; deactivated: number; skipped: string[]; errors: string[]; links: Record<string, string>; benchNumbers: Record<string, number> }

/**
 * Pushes design rooms to school_exam_rooms so Seat Allotment uses them.
 * Rows are matched by linked id, then by room name (unique per school); nothing is ever deleted. Rooms that were removed
 * from the plan are switched off, so exams cannot use them.
 */
export async function syncExamRooms(schoolId: string, d: SchoolDesign): Promise<SyncReport> {
  const report: SyncReport = {inserted: 0, updated: 0, deactivated: 0, skipped: [], errors: [], links: {}, benchNumbers: {}}
  if (!schoolId) { report.errors.push('No school selected.'); return report }
  const {data: existing, error} = await supabase.from('school_exam_rooms').select('id,room_name,is_active').eq('school_id', schoolId)
  if (error) { report.errors.push(error.message); return report }
  const byId = new Map((existing ?? []).map(r => [r.id as string, r.room_name as string]))
  const byName = new Map((existing ?? []).map(r => [r.room_name as string, r.id as string]))
  const buildingOrder = new Map(d.buildings.map((b, i) => [b.id, i]))
  const rooms = [...d.rooms].sort((a, b) => (buildingOrder.get(a.buildingId)! - buildingOrder.get(b.buildingId)!) || levelOf(d, a) - levelOf(d, b) || a.number.localeCompare(b.number, undefined, {numeric: true}))
  for (const [index, room] of rooms.entries()) {
    const code = roomCode(d, room)
    const linkedId = room.examRoomId && byId.has(room.examRoomId) ? room.examRoomId : undefined
    const canHost = roomTypeCanHostExams(room.type)
    if (!canHost || !room.examAvailable) {
      if (linkedId) {
        const {error: e} = await supabase.from('school_exam_rooms').update({is_active: false, updated_at: new Date().toISOString()}).eq('school_id', schoolId).eq('id', linkedId)
        if (e) report.errors.push(code + ': ' + e.message); else report.deactivated++
      }
      continue
    }
    const layout = benchLayout(d, room)
    const seats = layout.reduce((s, b) => s + b.seats.filter(x => x.available && !x.reserved).length, 0)
    const capacity = layout.length ? seats : room.manualCapacity || 0
    if (capacity <= 0) {
      report.skipped.push(code + (layout.length ? ' (no usable seats)' : ' (no benches or capacity)'))
      if (linkedId) await supabase.from('school_exam_rooms').update({is_active: false, updated_at: new Date().toISOString()}).eq('school_id', schoolId).eq('id', linkedId)
      continue
    }
    const b = d.buildings.find(v => v.id === room.buildingId)
    const payload = {
      school_id: schoolId, room_name: code, room_type: examRoomType(room), capacity, is_active: true,
      layout_x: Math.round(room.x), layout_y: Math.round(room.z), layout_width: Math.max(1, Math.round(room.width)), layout_height: Math.max(1, Math.round(room.depth)),
      room_width_ft: Math.round(room.width / 0.3048 * 10) / 10, room_length_ft: Math.round(room.depth / 0.3048 * 10) / 10,
      bench_layout: layout, wing_side: b?.wing ?? 'North Side', floor_number: Math.min(30, levelOf(d, room)), side_order: index + 1,
      seats_per_bench: layout.some(x => x.capacity >= 3) ? 3 : 2, bench_mode: 'manual',
      allotted_standard: room.standard || null, allotted_section: room.section || null, updated_at: new Date().toISOString(),
      design_meta: roomMeta(d, room, layout) as unknown as Record<string, unknown>,
    }
    const targetId = linkedId ?? byName.get(code)
    if (targetId) {
      const {error: e} = await writeRoom(schoolId, payload, targetId)
      if (e) { report.errors.push(code + ': ' + e); continue }
      report.updated++
      report.links[room.id] = targetId
    } else {
      const {id: newId, error: e} = await writeRoom(schoolId, payload)
      if (e || !newId) { report.errors.push(code + ': ' + (e ?? 'not saved')); continue }
      report.inserted++
      report.links[room.id] = newId
      byName.set(code, newId)
    }
    layout.forEach(entry => { report.benchNumbers[entry.objectId] = entry.benchNumber })
  }
  const kept = new Set([...Object.values(report.links), ...d.rooms.map(r => r.examRoomId)]), removed = new Set(d.ignoredExamRoomIds ?? [])
  const gone = (existing ?? []).filter(r => r.is_active && removed.has(r.id as string) && !kept.has(r.id as string)).map(r => r.id as string)
  if (gone.length) {
    const {error: e} = await supabase.from('school_exam_rooms').update({is_active: false, updated_at: new Date().toISOString()}).eq('school_id', schoolId).in('id', gone)
    if (e) report.errors.push('Rooms removed from the plan: ' + e.message); else report.deactivated += gone.length
  }
  return report
}

// The design_meta column arrives with migration 20261217120000; until it is applied, rooms sync without it.
let metaColumn = true
async function writeRoom(schoolId: string, payload: Record<string, unknown>, targetId?: string): Promise<{id?: string; error?: string}> {
  const run = async (p: Record<string, unknown>) => {
    if (targetId) { const {error} = await supabase.from('school_exam_rooms').update(p).eq('school_id', schoolId).eq('id', targetId); return {id: targetId, error: error?.message} }
    const {data, error} = await supabase.from('school_exam_rooms').insert(p).select('id').single()
    return {id: data?.id as string | undefined, error: error?.message}
  }
  const strip = () => { const rest = {...payload}; delete rest.design_meta; return rest }
  if (!metaColumn) return run(strip())
  const res = await run(payload)
  if (res.error && /design_meta/.test(res.error)) { metaColumn = false; return run(strip()) }
  return res
}

// ---------- Student, exam and duty records (read from the school's own tables) ----------

export interface ExamSchedule { id: string; academic_year: string; exam_name: string; standard_name: string; section_name: string; subject_name: string; exam_date: string; start_time: string | null; end_time: string | null }
export interface SeatAssignment { exam_schedule_id: string; student_person_id: string; room_id: string; bench_number: number; seat_number: number; exam_date: string; start_time: string | null; end_time: string | null }
export interface StudentInfo { person_id: string; full_name: string; roll: string; standard: string; section: string; admission?: string }
export interface DutyRow {
  room_id: string; exam_date: string; start_time: string; end_time: string; exam_name: string
  invigilator_person_id: string | null; standard_coordinator_person_id: string | null; exam_supervisor_person_id: string | null; rounds_staff_person_id: string | null; cleaner_person_id: string | null
}
export interface Publication { academic_year: string; exam_name: string; revision: number; status: 'published' | 'revising' | 'superseded'; published_at: string; rooms: unknown[]; seats: Record<string, unknown>[] }
export interface ExamData {
  schedules: ExamSchedule[]; seats: SeatAssignment[]; students: Map<string, StudentInfo>
  duties?: DutyRow[]; teachers?: {person_id: string; full_name: string}[]
  /** newest first; null when the publishing tables are missing */
  publications?: Publication[] | null
}

/** Reads every row of a query, 1000 at a time (the API returns at most 1000 rows per request). */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{data: unknown[] | null; error: {message: string} | null}>): Promise<T[]> {
  const out: T[] = [], size = 1000
  for (let from = 0; ; from += size) {
    const {data, error} = await page(from, from + size - 1)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []) as T[])
    if (!data || data.length < size) return out
  }
}

export async function loadStudents(schoolId: string): Promise<StudentInfo[]> {
  const rows = await allRows<{person_id: string; full_name: string; details: Record<string, string> | null}>((a, b) =>
    supabase.from('school_people').select('person_id,full_name,details').eq('school_id', schoolId).eq('record_type', 'Student').order('person_id').range(a, b))
  return rows.map(row => {
    const det = row.details ?? {}
    return {person_id: row.person_id, full_name: row.full_name, roll: String(det.roll_number || det.admission_number || row.person_id), admission: String(det.admission_number || row.person_id),
      standard: String(det.joining_standard || det.standard || ''), section: String(det.section || '')}
  })
}

export async function loadExamData(schoolId: string): Promise<ExamData> {
  const [s, seats, students, duties, teachers, pubs] = await Promise.all([
    supabase.from('school_exam_schedules').select('id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time').eq('school_id', schoolId).order('exam_date'),
    allRows<SeatAssignment>((a, b) => supabase.from('school_exam_seat_assignments').select('exam_schedule_id,student_person_id,room_id,bench_number,seat_number,exam_date,start_time,end_time').eq('school_id', schoolId).order('id').range(a, b)),
    loadStudents(schoolId),
    supabase.from('school_exam_room_duties').select('room_id,exam_date,start_time,end_time,exam_name,invigilator_person_id,standard_coordinator_person_id,exam_supervisor_person_id,rounds_staff_person_id,cleaner_person_id').eq('school_id', schoolId),
    supabase.from('school_people').select('person_id,full_name').eq('school_id', schoolId).eq('record_type', 'Teacher').order('full_name'),
    supabase.from('school_exam_seat_publications').select('academic_year,exam_name,revision,status,published_at,rooms,seats').eq('school_id', schoolId).order('revision', {ascending: false}),
  ])
  const failed = [s, duties, teachers].find(x => x.error)
  if (failed?.error) throw new Error(failed.error.message)
  return {
    schedules: (s.data ?? []) as ExamSchedule[], seats, students: new Map(students.map(x => [x.person_id, x])),
    duties: (duties.data ?? []) as DutyRow[], teachers: (teachers.data ?? []) as {person_id: string; full_name: string}[],
    publications: pubs.error ? null : (pubs.data ?? []) as Publication[],
  }
}

/** School name and logo for report headings. */
export async function loadSchoolHeading(schoolId: string): Promise<{name: string; logo: string}> {
  const {data} = await supabase.from('school_tenants').select('school_name,school_logo_url,school_logo_path').eq('school_id', schoolId).maybeSingle()
  const row = data as {school_name?: string; school_logo_url?: string | null; school_logo_path?: string | null} | null
  return {name: row?.school_name ?? '', logo: row?.school_logo_path ? supabase.storage.from('school-branding').getPublicUrl(row.school_logo_path).data.publicUrl : row?.school_logo_url ?? ''}
}

export const strengthsOf = (students: StudentInfo[]) => {
  const map = new Map<string, number>()
  students.forEach(s => { const k = s.standard + '|' + s.section; map.set(k, (map.get(k) ?? 0) + 1) })
  return map
}
