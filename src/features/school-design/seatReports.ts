// Exam seating reports: the same records feed the printed pages and the Excel files.
import type {Sheet} from '../../utils/xlsx'
import {benchLayout} from './examSync'
import {floorName, levelOf, roomCode} from './geometry'
import type {SeatRecord} from './seating'
import type {Room, SchoolDesign} from './types'

export interface ReportInfo { school: string; logo: string; exam: string; year: string; date: string; time: string; status: string }

export interface BenchLine { benchId: string; bench: string; capacity: number; available: number; students: (SeatRecord | null)[]; notes: string[] }
export interface RoomReport { room: Room; code: string; floor: string; building: string; invigilator: string; lines: BenchLine[]; perBench: number; capacity: number; occupied: number; reserved: number }

/** One line per bench with a place for every seat it has, however many that is. */
export function roomReports(d: SchoolDesign, records: SeatRecord[], invigilator: (r: Room) => string): RoomReport[] {
  const byRoom = new Map<string, SeatRecord[]>()
  records.forEach(r => { const list = byRoom.get(r.roomId); if (list) list.push(r); else byRoom.set(r.roomId, [r]) })
  return [...byRoom].map(([id, list]) => ({room: d.rooms.find(r => r.id === id)!, list})).filter(x => x.room).map(({room, list}) => {
    const seated = new Map(list.map(s => [s.benchId + '#' + s.seat, s]))
    const lines = benchLayout(d, room).sort((a, b) => a.benchNumber - b.benchNumber).map((b): BenchLine => ({benchId: b.objectId, bench: b.label, capacity: b.capacity, available: b.seats.filter(s => s.available && !s.reserved).length,
      students: b.seats.map(s => seated.get(b.objectId + '#' + s.seat) ?? null), notes: b.seats.map(s => !s.available ? 'Not in use' : s.reserved ? 'Reserved' : '')}))
    const reserved = lines.reduce((n, l) => n + l.notes.filter((x, i) => x === 'Reserved' && !l.students[i]).length, 0)
    return {room, code: roomCode(d, room), floor: floorName(levelOf(d, room)), building: d.buildings.find(b => b.id === room.buildingId)?.name ?? '', invigilator: invigilator(room), lines,
      perBench: Math.max(1, ...lines.map(l => l.capacity)), capacity: lines.reduce((n, l) => n + l.available, 0), occupied: list.length, reserved}
  }).sort((a, b) => a.code.localeCompare(b.code, undefined, {numeric: true}))
}

/** Students per class in name order, for the notice board. */
export function studentGroups(records: SeatRecord[]): {title: string; rows: SeatRecord[]}[] {
  const map = new Map<string, SeatRecord[]>()
  records.forEach(r => { const k = (r.standard + ' ' + r.section).trim(); const list = map.get(k); if (list) list.push(r); else map.set(k, [r]) })
  return [...map].map(([title, rows]) => ({title, rows: rows.sort((a, b) => a.name.localeCompare(b.name) || a.admission.localeCompare(b.admission, undefined, {numeric: true}))})).sort((a, b) => a.title.localeCompare(b.title, undefined, {numeric: true}))
}

const heading = (i: ReportInfo, title: string): (string | number)[][] => [[i.school], [title], ['Exam', i.exam, 'Academic year', i.year], ['Date', i.date, 'Session', i.time], ['Status', i.status], []]
const person = (s: SeatRecord) => s.name + ' (' + s.admission + ', ' + (s.standard + ' ' + s.section).trim() + ')'

export function studentSheet(info: ReportInfo, records: SeatRecord[]): Sheet {
  const rows = studentGroups(records).flatMap(g => g.rows)
  return {name: 'Student seating', bold: [0, 1], header: 6, widths: [7, 30, 16, 14, 10, 22, 18, 12, 10], rows: [...heading(info, 'Student seating allotment'), ['No.', 'Student name', 'Admission no.', 'Standard', 'Section', 'Subject', 'Room', 'Bench', 'Seat'],
    ...rows.map((s, i) => [i + 1, s.name, s.admission, s.standard, s.section, s.subject, s.room, s.bench, s.seat])]}
}
export function invigilatorSheets(info: ReportInfo, rooms: RoomReport[]): Sheet[] {
  return rooms.map(r => ({name: r.code, bold: [0, 1], header: 9, widths: [10, ...Array.from({length: r.perBench}, () => 40), 12], rows: [...heading(info, 'Invigilator seating report').slice(0, 5), ['Room', r.code, r.room.name, r.building + ', ' + r.floor], ['Invigilator', r.invigilator || 'Not assigned', 'Signature', ''], ['Seats', r.capacity, 'Students', r.occupied], [],
    ['Bench', ...Array.from({length: r.perBench}, (_, i) => 'Student ' + (i + 1)), 'Seated'], ...r.lines.map(l => [l.bench, ...Array.from({length: r.perBench}, (_, i) => i >= l.capacity ? '' : l.students[i] ? person(l.students[i]!) : l.notes[i] || 'Empty'), l.students.filter(Boolean).length])]}))
}
export function roomSheet(info: ReportInfo, rooms: RoomReport[]): Sheet {
  return {name: 'Room summary', bold: [0, 1], header: 6, widths: [18, 24, 22, 16, 10, 10, 12, 12, 12, 26], rows: [...heading(info, 'Room-wise seating plan'), ['Room', 'Name', 'Building', 'Floor', 'Benches', 'Seats', 'Occupied', 'Available', 'Reserved', 'Invigilator'],
    ...rooms.map(r => [r.code, r.room.name, r.building, r.floor, r.lines.length, r.capacity, r.occupied, Math.max(0, r.capacity - r.occupied), r.reserved, r.invigilator])]}
}
export function seatSheet(info: ReportInfo, rooms: RoomReport[]): Sheet {
  return {name: 'All seats', bold: [0, 1], header: 6, widths: [18, 10, 8, 12, 30, 16, 18, 22], rows: [...heading(info, 'Seats by room and bench'), ['Room', 'Bench', 'Seat', 'Status', 'Student', 'Admission no.', 'Class', 'Subject'],
    ...rooms.flatMap(r => r.lines.flatMap(l => l.students.map((s, i) => [r.code, l.bench, i + 1, s ? 'Occupied' : l.notes[i] === 'Reserved' ? 'Reserved' : l.notes[i] ? 'Unavailable' : 'Available', s?.name ?? '', s?.admission ?? '', s ? (s.standard + ' ' + s.section).trim() : '', s?.subject ?? ''])))]}
}
