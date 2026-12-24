// Rooms the school drew in School Design. Exam seating may use these and nothing else: an exam room record without a
// room in the plan (deleted from it, or left over from the old Classroom Designer) is never offered.
import { isValidDesign, normalizeDesign } from '../school-design/persistence'
import { seatingRoomOf } from '../school-design/seating'
import { natural } from '../exams/shared'
import { diffLayouts, parseRoom, type ExamRoomRow, type SeatingRoom } from './model'

export interface PlanRooms {
  /** exam rooms exactly as drawn, with the id of their exam room record */
  rooms: SeatingRoom[]
  /** ids of rooms whose drawing changed after the last Save, so their exam record is out of date */
  pending: Set<string>
  /** a plan with at least one room exists */
  drawn: boolean
}

const reservedSeats = (r: SeatingRoom) => r.benches.map(b => b.benchNumber + ':' + b.seats.filter(s => s.reserved).map(s => s.seat).join(',')).sort().join('|')

export function planRooms(design: unknown, rows: ExamRoomRow[]): PlanRooms {
  if (!isValidDesign(design)) return { rooms: [], pending: new Set(), drawn: false }
  const d = normalizeDesign(design), byId = new Map(rows.filter(r => r.is_active !== false).map(r => [r.id, r])), rooms: SeatingRoom[] = [], pending = new Set<string>()
  for (const room of d.rooms) {
    const row = room.examRoomId ? byId.get(room.examRoomId) : undefined
    if (!row || !room.examAvailable) continue
    const drawn = { ...seatingRoomOf(d, room), id: row.id }, saved = parseRoom(row)
    if (drawn.name !== saved.name || diffLayouts([saved], [drawn]).length || reservedSeats(drawn) !== reservedSeats(saved)) pending.add(row.id)
    rooms.push(drawn)
  }
  return { rooms: rooms.sort((a, b) => natural(a.name, b.name)), pending, drawn: d.rooms.length > 0 }
}
