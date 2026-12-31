// Classroom allotment: which section uses which classroom, and where each student sits every day.
// The room keeps standard + section (synced to school_exam_rooms), the design keeps student id -> bench seat.
// Students are always read from the school's student records, never copied.

import {availableSeats, toView} from '../exam-seating/model'
import {benchCapacity, benchLayout, roomBenchesOf, roomFront, type StudentInfo} from './examSync'
import {roomCode} from './geometry'
import {seatingRoomOf} from './seating'
import type {ClassSeat, Room, SchoolDesign} from './types'

export const sectionKey = (standard: string, section: string) => standard + '|' + section
export const byRoll = (a: StudentInfo, b: StudentInfo) => a.roll.localeCompare(b.roll, undefined, {numeric: true}) || a.full_name.localeCompare(b.full_name)
export interface SectionInfo { standard: string; section: string; key: string; students: StudentInfo[]; room?: Room; capacity: number; over: number }

export const roomForSection = (d: SchoolDesign, standard: string, section: string) => d.rooms.find(r => r.standard === standard && r.section === section)

/** Seats of a room for everyday classes: every seat on every bench that is in service. */
export function classCapacity(d: SchoolDesign, room: Room): number {
  const benches = roomBenchesOf(d, room.id)
  return benches.length ? benches.reduce((n, b) => n + classSeatsOf(b).length, 0) : room.manualCapacity ?? 0
}
const classSeatsOf = (b: SchoolDesign['objects'][number]) => b.unavailable ? [] : Array.from({length: benchCapacity(b)}, (_, i) => i + 1).filter(s => !(b.unavailableSeats ?? []).includes(s))

/** Every section of the school with its strength, room and capacity gap. */
export function sectionList(d: SchoolDesign, standards: {name: string; sections: string[]}[], students: StudentInfo[]): SectionInfo[] {
  const byKey = new Map<string, StudentInfo[]>()
  students.forEach(s => { const k = sectionKey(s.standard, s.section); const list = byKey.get(k); if (list) list.push(s); else byKey.set(k, [s]) })
  return standards.flatMap(st => st.sections.map(section => {
    const key = sectionKey(st.name, section)
    const list = (byKey.get(key) ?? []).sort(byRoll)
    const room = roomForSection(d, st.name, section)
    const capacity = room ? classCapacity(d, room) : 0
    return {standard: st.name, section, key, students: list, room, capacity, over: room ? Math.max(0, list.length - capacity) : 0}
  }))
}

/** Rooms a section can be given: classrooms, labs and halls, best fit first, rooms too small last. */
export function roomChoices(d: SchoolDesign, strength: number): {room: Room; capacity: number; fits: boolean; takenBy: string}[] {
  return d.rooms.filter(r => ['classroom', 'laboratory', 'computer_lab', 'exam_hall', 'auditorium', 'library'].includes(r.type)).map(room => {
    const capacity = classCapacity(d, room)
    return {room, capacity, fits: capacity >= strength && capacity > 0, takenBy: room.standard ? (room.standard + ' ' + room.section).trim() : ''}
  }).sort((a, b) => Number(!!a.takenBy) - Number(!!b.takenBy) || Number(b.fits) - Number(a.fits) || (a.fits ? a.capacity - b.capacity : b.capacity - a.capacity) || roomCode(d, a.room).localeCompare(roomCode(d, b.room), undefined, {numeric: true}))
}

/** Gives a room to a section (mutates). The section leaves its old room; a section already in the room loses it. */
export function allotRoom(d: SchoolDesign, roomId: string, standard: string, section: string, students: StudentInfo[]) {
  const room = d.rooms.find(r => r.id === roomId); if (!room) return
  d.rooms.forEach(r => { if (r.standard === standard && r.section === section) { r.standard = ''; r.section = '' } })
  clearRoomSeats(d, roomId)
  room.standard = standard; room.section = section
  arrangeClass(d, room, students)
}
export function releaseRoom(d: SchoolDesign, roomId: string) {
  const room = d.rooms.find(r => r.id === roomId); if (!room) return
  clearRoomSeats(d, roomId); room.standard = ''; room.section = ''
}
function clearRoomSeats(d: SchoolDesign, roomId: string) {
  const benches = new Set(roomBenchesOf(d, roomId).map(b => b.id))
  d.classSeats = (d.classSeats ?? []).filter(s => !benches.has(s.benchId))
}

/** Usable seats of a room, front row first, left to right as the class sees the board. */
function classOrder(d: SchoolDesign, room: Room): {benchId: string; seat: number}[] {
  const ids = new Map(benchLayout(d, room).map(b => [b.benchNumber, b.objectId])), front = roomFront(d, room)
  return availableSeats(seatingRoomOf(d, room)).map(x => ({x, v: toView(front, x.seat.xm, x.seat.zm)}))
    .sort((a, b) => Math.round(a.v.v * 4) - Math.round(b.v.v * 4) || a.v.u - b.v.u)
    .map(({x}) => ({benchId: ids.get(x.bench.benchNumber)!, seat: x.seat.seat}))
}

/** Seats the section in roll order, front benches first. Returns how many students found no seat. */
export function arrangeClass(d: SchoolDesign, room: Room, students: StudentInfo[]): number {
  const ids = new Set(students.map(s => s.person_id))
  clearRoomSeats(d, room.id)
  const seats = classOrder(d, room)
  const next: ClassSeat[] = students.slice(0, seats.length).map((s, i) => ({studentId: s.person_id, ...seats[i]}))
  d.classSeats = [...(d.classSeats ?? []).filter(s => !ids.has(s.studentId)), ...next]
  return Math.max(0, students.length - seats.length)
}

/** Gives students of the section who have no seat a free one; everybody else stays where they are. Returns how many are left without a seat. */
export function fillSeats(d: SchoolDesign, room: Room, students: StudentInfo[]): number {
  const plan = classPlan(d, room, students)
  if (!plan.length) return arrangeClass(d, room, students)
  const seated = new Set(plan.map(p => p.studentId)), taken = new Set(plan.map(p => p.benchId + '#' + p.seat)), waiting = students.filter(s => !seated.has(s.person_id))
  if (!waiting.length) return 0
  const free = classOrder(d, room).filter(s => !taken.has(s.benchId + '#' + s.seat)), ids = new Set(waiting.map(s => s.person_id))
  d.classSeats = [...(d.classSeats ?? []).filter(s => !ids.has(s.studentId)), ...waiting.slice(0, free.length).map((s, i) => ({studentId: s.person_id, ...free[i]}))]
  return Math.max(0, waiting.length - free.length)
}

/** Valid seats of a room's section: real, in service, one student each, and only students still in the section. */
export function classPlan(d: SchoolDesign, room: Room | undefined, students: StudentInfo[]): ClassSeat[] {
  if (!room) return []
  const benches = new Map(roomBenchesOf(d, room.id).map(b => [b.id, new Set(classSeatsOf(b))]))
  const ids = new Set(students.map(s => s.person_id)), used = new Set<string>(), seen = new Set<string>()
  return (d.classSeats ?? []).filter(s => {
    const k = s.benchId + '#' + s.seat
    if (!ids.has(s.studentId) || seen.has(s.studentId) || used.has(k) || !benches.get(s.benchId)?.has(s.seat)) return false
    used.add(k); seen.add(s.studentId); return true
  })
}

/** Moves a student to a seat; a student already there swaps places (or is left without a seat). */
export function placeInClass(d: SchoolDesign, plan: ClassSeat[], studentId: string, benchId: string, seat: number) {
  const from = plan.find(s => s.studentId === studentId), there = plan.find(s => s.benchId === benchId && s.seat === seat)
  if (there?.studentId === studentId) return
  const touched = new Set([studentId, there?.studentId])
  const next = (d.classSeats ?? []).filter(s => !touched.has(s.studentId) && !(s.benchId === benchId && s.seat === seat))
  next.push({studentId, benchId, seat})
  if (there && from) next.push({studentId: there.studentId, benchId: from.benchId, seat: from.seat})
  d.classSeats = next
}

/** Rooms for every section that has none: biggest sections first, smallest free classroom that fits. Returns the sections left over. */
export function autoAllot(d: SchoolDesign, sections: SectionInfo[]): {done: number; left: SectionInfo[]} {
  let done = 0
  const left: SectionInfo[] = []
  for (const s of sections.filter(x => !x.room && x.students.length).sort((a, b) => b.students.length - a.students.length)) {
    const pick = roomChoices(d, s.students.length).find(c => c.fits && !c.takenBy && c.room.type === 'classroom')
    if (!pick) { left.push(s); continue }
    allotRoom(d, pick.room.id, s.standard, s.section, s.students); done++
  }
  return {done, left}
}
