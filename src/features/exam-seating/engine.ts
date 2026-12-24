// Seat allocation over the real seats of the saved School Design.
// The engine reads each room's actual seat positions, works out which seats are physically next to each other
// (same bench, or within the neighbour distance), and fills seats front to back so that students who share a
// mixing key (subject, standard or class) do not sit together. It never creates a seat.

import {availableSeats, seatCode, seatsInFillOrder, slotKey, type BenchRec, type SeatRec, type SeatingRoom} from './model'

export type MixRule = 'subject' | 'standard' | 'class' | 'none'
export interface StudentIn { id: string; name: string; roll: string }
/** One exam paper sitting in the session: a standard + section writing a subject. */
export interface CohortIn { key: string; subject: string; standard: string; section: string; students: StudentIn[] }
export interface AllocOptions {
  rule: MixRule
  /** seats closer than this (metres, centre to centre) count as neighbours; same-bench seats always do */
  neighbourDistance: number
  /** leave a real seat empty instead of seating two same-key students together, while spare seats remain */
  useSpareSeats: boolean
  /** most students on one bench, spread along it (0 or unset = every seat) */
  maxPerBench?: number
  /** smallest distance between any two students in metres (0 or unset = no limit) */
  minSpacing?: number
}
export interface Allocation {
  cohortKey: string; studentId: string; roomId: string; benchNumber: number; seat: number
  benchLabel: string; seatLabel: string; seatRef: string
}
export interface AllocResult { allocations: Allocation[]; conflicts: {a: string; b: string; roomId: string; sameBench: boolean}[]; unseated: {cohortKey: string; studentId: string}[]; capacity: number }

export const DEFAULT_OPTIONS: AllocOptions = {rule: 'standard', neighbourDistance: 0.9, useSpareSeats: true}

export const mixKey = (rule: MixRule, c: Pick<CohortIn, 'subject' | 'standard' | 'section' | 'key'>) =>
  rule === 'subject' ? 'sub:' + c.subject.trim().toLowerCase() : rule === 'standard' ? 'std:' + c.standard.trim().toLowerCase() : rule === 'class' ? 'cls:' + c.standard.trim().toLowerCase() + '|' + c.section.trim().toLowerCase() : 'paper:' + c.key

/** Seats of a room the spacing rules allow, front to back. */
export function spacedSeats(room: SeatingRoom, opts: Pick<AllocOptions, 'maxPerBench' | 'minSpacing'>) {
  let list = seatsInFillOrder(room)
  const per = opts.maxPerBench ?? 0
  if (per > 0) {
    const keep = new Set<string>()
    for (const b of room.benches) {
      const seats = list.filter(x => x.bench === b).map(x => x.seat.seat).sort((p, q) => p - q)
      if (seats.length <= per) seats.forEach(s => keep.add(b.benchNumber + '#' + s))
      else for (let i = 0; i < per; i++) keep.add(b.benchNumber + '#' + seats[per === 1 ? 0 : Math.round(i * (seats.length - 1) / (per - 1))])
    }
    list = list.filter(x => keep.has(x.bench.benchNumber + '#' + x.seat.seat))
  }
  const gap = opts.minSpacing ?? 0
  if (gap > 0) {
    const used: typeof list = []
    for (const x of list) if (used.every(u => Math.hypot(u.seat.xm - x.seat.xm, u.seat.zm - x.seat.zm) >= gap - 1e-6)) used.push(x)
    list = used
  }
  return list
}

interface Node { key: string; room: SeatingRoom; bench: BenchRec; seat: SeatRec }

/** Neighbour lists for the usable seats of a room, from the real seat coordinates. */
export function neighbours(room: SeatingRoom, distance: number): Map<string, {key: string; sameBench: boolean}[]> {
  const seats = availableSeats(room).map(x => ({key: slotKey({roomId: room.id, benchNumber: x.bench.benchNumber, seat: x.seat.seat}), ...x}))
  const out = new Map<string, {key: string; sameBench: boolean}[]>(seats.map(s => [s.key, []]))
  for (let i = 0; i < seats.length; i++) for (let j = i + 1; j < seats.length; j++) {
    const a = seats[i], b = seats[j]
    const sameBench = a.bench.benchNumber === b.bench.benchNumber
    if (!sameBench && Math.hypot(a.seat.xm - b.seat.xm, a.seat.zm - b.seat.zm) > distance) continue
    out.get(a.key)!.push({key: b.key, sameBench}); out.get(b.key)!.push({key: a.key, sameBench})
  }
  return out
}

/**
 * Allocates students of one exam session to the usable seats of the given rooms (in the order given).
 * Each seat goes to the cohort with the fewest clashes with its already-seated neighbours (same bench counts 3×),
 * ties going to the cohort with the most students left, so cohorts interleave across the hall.
 */
export function allocateSession(rooms: SeatingRoom[], cohorts: CohortIn[], opts: AllocOptions = DEFAULT_OPTIONS): AllocResult {
  const queues = cohorts.map(c => ({c, mix: mixKey(opts.rule, c), left: [...c.students]}))
  const total = queues.reduce((s, q) => s + q.left.length, 0)
  const order: Node[] = rooms.flatMap(room => spacedSeats(room, opts).map(x => ({key: slotKey({roomId: room.id, benchNumber: x.bench.benchNumber, seat: x.seat.seat}), room, bench: x.bench, seat: x.seat})))
  const capacity = order.length
  const adj = new Map<string, {key: string; sameBench: boolean}[]>()
  rooms.forEach(r => neighbours(r, opts.neighbourDistance).forEach((v, k) => adj.set(k, v)))
  const seatedMix = new Map<string, string>()
  const allocations: Allocation[] = []
  const conflicts: AllocResult['conflicts'] = []
  let remaining = total
  for (let i = 0; i < order.length && remaining > 0; i++) {
    const node = order[i]
    const near = adj.get(node.key) ?? []
    let best = -1, bestScore = Infinity
    queues.forEach((q, qi) => {
      if (!q.left.length) return
      const score = opts.rule === 'none' ? 0 : near.reduce((s, n) => s + (seatedMix.get(n.key) === q.mix ? (n.sameBench ? 3 : 1) : 0), 0)
      if (score < bestScore || (score === bestScore && q.left.length > queues[best].left.length)) { best = qi; bestScore = score }
    })
    if (best < 0) break
    const spare = (capacity - i) - remaining
    if (bestScore > 0 && opts.useSpareSeats && spare > 0) continue // keep this real seat EMPTY rather than seat neighbours together
    const q = queues[best]
    const student = q.left.shift()!
    remaining--
    seatedMix.set(node.key, q.mix)
    if (bestScore > 0) near.filter(n => seatedMix.get(n.key) === q.mix).forEach(n => conflicts.push({a: node.key, b: n.key, roomId: node.room.id, sameBench: n.sameBench}))
    allocations.push({cohortKey: q.c.key, studentId: student.id, roomId: node.room.id, benchNumber: node.bench.benchNumber, seat: node.seat.seat,
      benchLabel: node.bench.label, seatLabel: node.seat.label, seatRef: seatCode(node.room, node.bench, node.seat)})
  }
  const unseated = queues.flatMap(q => q.left.map(s => ({cohortKey: q.c.key, studentId: s.id})))
  return {allocations, conflicts, unseated, capacity}
}

// ---------- validation ----------

export interface PlacedSeat { cohortKey: string; studentId: string; roomId: string; benchNumber: number; seat: number; slot: string }
export interface PlanIssue { level: 'error' | 'warning'; message: string; studentId?: string; slot?: string }

/**
 * Checks a plan against the current seat records: every student seated once per paper and once per time slot,
 * every seat used once per time slot, and every seat real and usable.
 */
export function validatePlan(rooms: SeatingRoom[], seats: PlacedSeat[]): PlanIssue[] {
  const issues: PlanIssue[] = []
  const byId = new Map(rooms.map(r => [r.id, r]))
  const studentSlot = new Map<string, string>(), seatSlot = new Map<string, string>(), paperStudent = new Set<string>()
  for (const s of seats) {
    const room = byId.get(s.roomId)
    const bench = room?.benches.find(b => b.benchNumber === s.benchNumber)
    const seat = bench?.seats.find(x => x.seat === s.seat)
    const where = (room?.name ?? 'Unknown room') + ' bench ' + (bench?.label ?? s.benchNumber) + ' seat ' + s.seat
    if (!room) issues.push({level: 'error', message: 'Seat is in a room that is not an exam room in the school plan (' + where + ').', studentId: s.studentId})
    else if (!bench) issues.push({level: 'error', message: where + ' no longer exists in School Design.', studentId: s.studentId})
    else if (!seat) issues.push({level: 'error', message: where + ' no longer exists (bench has ' + bench.capacity + ' seat' + (bench.capacity > 1 ? 's' : '') + ').', studentId: s.studentId})
    else if (!seat.available || !bench.available) issues.push({level: 'error', message: where + ' is marked unavailable in School Design.', studentId: s.studentId})
    const paperKey = s.cohortKey + '|' + s.studentId
    if (paperStudent.has(paperKey)) issues.push({level: 'error', message: 'Student ' + s.studentId + ' is seated twice for the same paper.', studentId: s.studentId})
    paperStudent.add(paperKey)
    const sk = s.slot + '|' + s.studentId
    if (studentSlot.has(sk) && studentSlot.get(sk) !== s.cohortKey) issues.push({level: 'error', message: 'Student ' + s.studentId + ' has two seats in the same time slot.', studentId: s.studentId})
    studentSlot.set(sk, s.cohortKey)
    const seatKey = s.slot + '|' + s.roomId + '#' + s.benchNumber + '#' + s.seat
    if (seatSlot.has(seatKey)) issues.push({level: 'error', message: where + ' is given to two students in the same time slot.', studentId: s.studentId, slot: s.slot})
    seatSlot.set(seatKey, s.studentId)
  }
  return issues
}

/** Moves a student to another seat in the same time slot; swaps when the target seat is taken. Returns the new list or an error. */
export function reassign<T extends PlacedSeat>(seats: T[], studentId: string, slot: string, target: {roomId: string; benchNumber: number; seat: number}, rooms: SeatingRoom[], label: (s: T, room: SeatingRoom, bench: BenchRec, seat: SeatRec) => T): T[] | string {
  const room = rooms.find(r => r.id === target.roomId)
  const bench = room?.benches.find(b => b.benchNumber === target.benchNumber)
  const seat = bench?.seats.find(s => s.seat === target.seat)
  if (!room || !bench || !seat) return 'That seat does not exist in the saved School Design.'
  if (!seat.available || !bench.available) return 'That seat is marked unavailable in School Design.'
  const i = seats.findIndex(s => s.studentId === studentId && s.slot === slot)
  if (i < 0) return 'Student is not seated in this session.'
  const from = seats[i]
  const j = seats.findIndex(s => s.slot === slot && s.roomId === target.roomId && s.benchNumber === target.benchNumber && s.seat === target.seat)
  const next = [...seats]
  next[i] = label({...from, roomId: target.roomId, benchNumber: target.benchNumber, seat: target.seat}, room, bench, seat)
  if (j >= 0 && j !== i) {
    const fromRoom = rooms.find(r => r.id === from.roomId), fromBench = fromRoom?.benches.find(b => b.benchNumber === from.benchNumber), fromSeat = fromBench?.seats.find(s => s.seat === from.seat)
    if (!fromRoom || !fromBench || !fromSeat || !fromSeat.available) return 'The other student cannot be swapped into a seat that no longer exists.'
    next[j] = label({...seats[j], roomId: from.roomId, benchNumber: from.benchNumber, seat: from.seat}, fromRoom, fromBench, fromSeat)
  }
  return next
}
