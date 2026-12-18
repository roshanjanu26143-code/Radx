import {supabase} from '../../lib/supabase'
import {isSeatingBench} from './assets'
import {floorCode, floorName, levelOf, roomCode, roomTypeCanHostExams, rotateXZ, seatOffsets} from './geometry'
import type {DesignObject, Room, SchoolDesign, Side} from './types'

/**
 * Bench layout written to school_exam_rooms.bench_layout. This is the seat record Seat Allotment allocates from.
 * x / y keep the old pixel units (50 px = 1 m from the room's north-west corner) for older readers;
 * xm / zm / rotation / width / depth / seats are metres from the room centre.
 * benchNumber is stable: a bench keeps its number when it is moved, and new benches get the next free number.
 */
export interface BenchLayoutSeat { seat: number; label: string; xm: number; zm: number; available: boolean }
export interface BenchLayoutEntry {
  benchNumber: number; label: string; capacity: number; available: boolean; row: number; column: number; x: number; y: number
  xm: number; zm: number; rotation: number; width: number; depth: number; asset: string; objectId: string; seats: BenchLayoutSeat[]
}

/** Facts about the room that seating charts, slips and seat references need. */
export interface ExamRoomMeta {
  source: 'school-design'; buildingName: string; buildingCode: string; floorLevel: number; floorName: string; floorCode: string
  roomNumber: string; roomName: string; roomType: string; widthM: number; depthM: number
  front: Side; doorSide: Side; doorOffset: number; benches: number; seats: number; unavailableSeats: number
}

export const roomBenchesOf = (d: SchoolDesign, roomId: string) =>
  d.objects.filter(o => o.roomId === roomId && isSeatingBench(o.asset)).sort((a, b) => a.z - b.z || a.x - b.x)

/** Stable bench numbers for a room: existing numbers are kept (first one wins on duplicates), new benches get the next free number. */
export function benchNumbersFor(d: SchoolDesign, roomId: string): Map<string, number> {
  const benches = roomBenchesOf(d, roomId)
  const out = new Map<string, number>()
  const used = new Set<number>()
  benches.forEach(b => { const n = Math.floor(Number(b.benchNumber)); if (n > 0 && !used.has(n)) { used.add(n); out.set(b.id, n) } })
  let next = 1
  benches.forEach(b => { if (out.has(b.id)) return; while (used.has(next)) next++; used.add(next); out.set(b.id, next) })
  return out
}

/** Side of the room the students face: the wall nearest a board in the room, otherwise north. */
export function roomFront(d: SchoolDesign, room: Room): Side {
  const board = d.objects.find(o => o.roomId === room.id && /board/.test(o.asset) && o.asset !== 'notice_board')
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
    const off = new Set(b.unavailableSeats ?? [])
    const seats = seatOffsets({...b, seats: capacity}).map((o, s) => {
      const p = rotateXZ(o, 0.25, b.rotation)
      return {seat: s + 1, label: String(s + 1), xm: round(b.x - room.x + p.x), zm: round(b.z - room.z + p.z), available: !b.unavailable && !off.has(s + 1)}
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
export const benchCapacity = (b: DesignObject) => b.asset === 'desk_single' || b.asset === 'exam_chair_desk' ? 1 : b.asset === 'bench3' ? 3 : Math.min(3, Math.max(1, b.seats ?? 2))
/** Seats on a bench that can be used for exams. */
export const benchAvailableSeats = (b: DesignObject) => b.unavailable ? 0 : Array.from({length: benchCapacity(b)}, (_, i) => i + 1).filter(n => !(b.unavailableSeats ?? []).includes(n)).length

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
  return {
    source: 'school-design', buildingName: b?.name ?? '', buildingCode: b?.code ?? '', floorLevel: level, floorName: floor?.name || floorName(level), floorCode: floorCode(level),
    roomNumber: room.number, roomName: room.name, roomType: room.type, widthM: round(room.width), depthM: round(room.depth),
    front: roomFront(d, room), doorSide: room.doorSide, doorOffset: room.doorOffset,
    benches: layout.length, seats: layout.reduce((s, x) => s + x.seats.filter(v => v.available).length, 0),
    unavailableSeats: layout.reduce((s, x) => s + x.seats.filter(v => !v.available).length, 0),
  }
}

export const examRoomType = (room: Room) => room.type === 'laboratory' ? 'lab' : room.type === 'computer_lab' ? 'computer_lab' : 'classroom'

export interface SyncReport { inserted: number; updated: number; deactivated: number; skipped: string[]; errors: string[]; links: Record<string, string>; benchNumbers: Record<string, number> }

/**
 * Pushes design rooms to school_exam_rooms so Seat Allotment uses them.
 * Rows are matched by linked id, then by room name (unique per school); nothing is ever deleted.
 */
export async function syncExamRooms(schoolId: string, d: SchoolDesign): Promise<SyncReport> {
  const report: SyncReport = {inserted: 0, updated: 0, deactivated: 0, skipped: [], errors: [], links: {}, benchNumbers: {}}
  if (!schoolId) { report.errors.push('No school selected.'); return report }
  const {data: existing, error} = await supabase.from('school_exam_rooms').select('id,room_name').eq('school_id', schoolId)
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
    const seats = layout.reduce((s, b) => s + b.seats.filter(x => x.available).length, 0)
    const capacity = layout.length ? seats : room.manualCapacity || 0
    if (capacity <= 0) {
      report.skipped.push(code + (layout.length ? ' (every bench is marked unavailable)' : ' (no benches or capacity)'))
      if (linkedId) await supabase.from('school_exam_rooms').update({is_active: false, updated_at: new Date().toISOString()}).eq('school_id', schoolId).eq('id', linkedId)
      continue
    }
    const b = d.buildings.find(v => v.id === room.buildingId)
    const payload = {
      school_id: schoolId, room_name: code, room_type: examRoomType(room), capacity, is_active: true,
      layout_x: Math.round(room.x), layout_y: Math.round(room.z), layout_width: Math.max(1, Math.round(room.width)), layout_height: Math.max(1, Math.round(room.depth)),
      room_width_ft: Math.round(room.width / 0.3048 * 10) / 10, room_length_ft: Math.round(room.depth / 0.3048 * 10) / 10,
      bench_layout: layout, wing_side: b?.wing ?? 'North Side', floor_number: Math.min(30, levelOf(d, room)), side_order: index + 1,
      seats_per_bench: layout.some(x => x.capacity === 3) ? 3 : 2, bench_mode: 'manual',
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

// ---------- Exam allocations (read-only) ----------

export interface ExamSchedule { id: string; academic_year: string; exam_name: string; standard_name: string; section_name: string; subject_name: string; exam_date: string; start_time: string | null; end_time: string | null }
export interface SeatAssignment { exam_schedule_id: string; student_person_id: string; room_id: string; bench_number: number; seat_number: number; exam_date: string; start_time: string | null; end_time: string | null }
export interface StudentInfo { person_id: string; full_name: string; roll: string; standard: string; section: string }
export interface ExamData { schedules: ExamSchedule[]; seats: SeatAssignment[]; students: Map<string, StudentInfo>; examRooms: Map<string, {id: string; room_name: string; capacity: number; bench_layout: BenchLayoutEntry[]}> }

export async function loadExamData(schoolId: string): Promise<ExamData> {
  const [s, a, p, r] = await Promise.all([
    supabase.from('school_exam_schedules').select('id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time').eq('school_id', schoolId).order('exam_date'),
    supabase.from('school_exam_seat_assignments').select('exam_schedule_id,student_person_id,room_id,bench_number,seat_number,exam_date,start_time,end_time').eq('school_id', schoolId),
    supabase.from('school_people').select('person_id,full_name,details').eq('school_id', schoolId).eq('record_type', 'Student'),
    supabase.from('school_exam_rooms').select('id,room_name,capacity,bench_layout').eq('school_id', schoolId),
  ])
  const failed = [s, a, p, r].find(x => x.error)
  if (failed?.error) throw new Error(failed.error.message)
  const students = new Map<string, StudentInfo>()
  for (const row of (p.data ?? []) as {person_id: string; full_name: string; details: Record<string, string> | null}[]) {
    const det = row.details ?? {}
    students.set(row.person_id, {person_id: row.person_id, full_name: row.full_name, roll: String(det.roll_number || det.admission_number || row.person_id),
      standard: String(det.joining_standard || det.standard || ''), section: String(det.section || '')})
  }
  return {
    schedules: (s.data ?? []) as ExamSchedule[], seats: (a.data ?? []) as SeatAssignment[], students,
    examRooms: new Map(((r.data ?? []) as {id: string; room_name: string; capacity: number; bench_layout: BenchLayoutEntry[]}[]).map(x => [x.id, x])),
  }
}

/** Student counts per standard + section, used by the room information panel. */
export async function loadSectionStrengths(schoolId: string): Promise<Map<string, number>> {
  const {data} = await supabase.from('school_people').select('details').eq('school_id', schoolId).eq('record_type', 'Student')
  const map = new Map<string, number>()
  for (const row of (data ?? []) as {details: Record<string, string> | null}[]) {
    const d = row.details ?? {}
    const key = String(d.joining_standard || d.standard || '') + '|' + String(d.section || '')
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
}
