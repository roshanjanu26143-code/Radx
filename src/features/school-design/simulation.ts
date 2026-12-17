import {create} from 'zustand'
import {benchCapacity, benchNumbersFor, roomBenchesOf, roomCapacity, type ExamData, type SeatAssignment, type StudentInfo} from './examSync'
import {floorElevation, rotateXZ, seatOffsets} from './geometry'
import type {DesignObject, Room, SchoolDesign} from './types'

export interface SimState {
  data: ExamData | null
  loading: boolean
  error: string
  exam: string
  session: string
  roomId: string
  studentId: string
  set: (p: Partial<SimState>) => void
}
export const useSim = create<SimState>(set => ({data: null, loading: false, error: '', exam: '', session: '', roomId: '', studentId: '', set: p => set(p)}))

export const sessionKey = (s: {exam_date: string; start_time: string | null; end_time: string | null}) => [s.exam_date, (s.start_time ?? '').slice(0, 5), (s.end_time ?? '').slice(0, 5)].join('|')
export const sessionLabel = (key: string) => {
  const [date, start, end] = key.split('|')
  const d = new Date(date + 'T00:00:00')
  return (isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'})) + (start ? ' · ' + start + (end ? '–' + end : '') : '')
}

export function examNames(data: ExamData): string[] {
  const withSeats = new Set(data.seats.map(s => s.exam_schedule_id))
  const names = new Map<string, boolean>()
  data.schedules.forEach(s => names.set(s.exam_name, (names.get(s.exam_name) ?? false) || withSeats.has(s.id)))
  return [...names.keys()].sort((a, b) => Number(names.get(b)) - Number(names.get(a)) || a.localeCompare(b))
}

export function sessionsFor(data: ExamData, exam: string): string[] {
  const ids = new Set(data.schedules.filter(s => s.exam_name === exam).map(s => s.id))
  const keys = new Set<string>()
  data.seats.filter(s => ids.has(s.exam_schedule_id)).forEach(s => keys.add(sessionKey(s)))
  if (!keys.size) data.schedules.filter(s => s.exam_name === exam).forEach(s => keys.add(sessionKey(s)))
  return [...keys].sort()
}

export interface PlacedSeat {
  seat: SeatAssignment
  student: StudentInfo | null
  subject: string
  standard: string
  section: string
  examRoomId: string
  room: Room | null
  bench: DesignObject | null
  position: {x: number; y: number; z: number} | null
}
export interface RoomUsage { examRoomId: string; room: Room | null; name: string; assigned: number; capacity: number; seats: PlacedSeat[]; emptySeats: {x: number; y: number; z: number; bench: number; seat: number}[] }

/** Puts every saved seat assignment of a session at its real bench seat in the design. */
export function sessionSeating(d: SchoolDesign, data: ExamData, exam: string, session: string): {rooms: RoomUsage[]; unplaced: number} {
  const schedules = new Map(data.schedules.filter(s => s.exam_name === exam).map(s => [s.id, s]))
  const seats = data.seats.filter(s => schedules.has(s.exam_schedule_id) && sessionKey(s) === session)
  const roomsByExamId = new Map(d.rooms.filter(r => r.examRoomId).map(r => [r.examRoomId!, r]))
  const byRoom = new Map<string, SeatAssignment[]>()
  seats.forEach(s => byRoom.set(s.room_id, [...(byRoom.get(s.room_id) ?? []), s]))
  const out: RoomUsage[] = []
  let unplaced = 0
  for (const [examRoomId, list] of byRoom) {
    const room = roomsByExamId.get(examRoomId) ?? null
    const benches = room ? roomBenchesOf(d, room.id) : []
    const building = room ? d.buildings.find(b => b.id === room.buildingId) : undefined
    const elevation = room ? floorElevation(building, room.floorId) : 0
    const numbers = room ? benchNumbersFor(d, room.id) : new Map<string, number>()
    const benchFor = (n: number) => benches.find(b => numbers.get(b.id) === n) ?? null
    const seatPos = (bench: DesignObject, seatNo: number) => {
      const offs = seatOffsets({...bench, seats: benchCapacity(bench)})
      const off = offs[Math.min(offs.length - 1, Math.max(0, seatNo - 1))]
      const p = rotateXZ(off, 0.22, bench.rotation)
      return {x: bench.x + p.x, y: elevation, z: bench.z + p.z}
    }
    const placed: PlacedSeat[] = list.map(seat => {
      const sch = schedules.get(seat.exam_schedule_id)
      const bench = room ? benchFor(seat.bench_number) : null
      const position = bench ? seatPos(bench, seat.seat_number) : null
      if (!position) unplaced++
      return {seat, student: data.students.get(seat.student_person_id) ?? null, subject: sch?.subject_name ?? '', standard: sch?.standard_name ?? '', section: sch?.section_name ?? '', examRoomId, room, bench, position}
    }).sort((a, b) => a.seat.bench_number - b.seat.bench_number || a.seat.seat_number - b.seat.seat_number)
    const taken = new Set(list.map(s => s.bench_number + ':' + s.seat_number))
    const emptySeats: RoomUsage['emptySeats'] = []
    benches.forEach(bench => {
      const num = numbers.get(bench.id)!
      if (bench.unavailable) return
      for (let s = 1; s <= benchCapacity(bench); s++) if (!taken.has(num + ':' + s) && !(bench.unavailableSeats ?? []).includes(s)) emptySeats.push({...seatPos(bench, s), bench: num, seat: s})
    })
    const capacity = room ? roomCapacity(d, room) : data.examRooms.get(examRoomId)?.capacity ?? 0
    out.push({examRoomId, room, name: data.examRooms.get(examRoomId)?.room_name ?? room?.name ?? 'Room', assigned: list.length, capacity, seats: placed, emptySeats})
  }
  out.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}))
  return {rooms: out, unplaced}
}
