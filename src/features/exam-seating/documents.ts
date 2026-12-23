import type { Bench, Block, DocSection, SchoolDoc } from '../documents'
import { byStandard, className, clock, day, natural, weekday } from '../exams/shared'
import { locationLines, toView, type BenchRec, type SeatingRoom } from './model'

export interface SeatedStudent {
  studentId: string; name: string; roll: string; standard: string; section: string; subject: string
  roomId: string; benchNumber: number; seat: number; seatRef: string; date: string; start: string; end: string
}
export interface SeatingContext { examName: string; academicYear: string; status: string; filters: string; duty: (seat: SeatedStudent) => { invigilator: string; supervisor: string } }

/** Splits sorted positions where the gap to the next one is larger than the tolerance. */
const groups = (values: number[], gap: number) => { const s = [...values].sort((a, b) => a - b), starts = s.filter((v, i) => i === 0 || v - s[i - 1] > gap); return (v: number) => { let i = 0; while (i + 1 < starts.length && v >= starts[i + 1] - 1e-9) i++; return i } }

/** The rows and columns of a room as it is drawn in School Design, seen from the back with the board at the top. */
export function benchGrid(room: SeatingRoom): { rows: number; cols: number; at: Map<number, { row: number; col: number }> } {
  const spots = room.benches.map(b => ({ b, ...toView(room.meta.front, b.xm, b.zm) })), at = new Map<number, { row: number; col: number }>()
  if (!spots.length) return { rows: 0, cols: 0, at }
  const side = (b: BenchRec, across: boolean) => { const turned = Math.abs(b.rotation % 180) > 45 && Math.abs(b.rotation % 180) < 135, viewTurned = room.meta.front === 'east' || room.meta.front === 'west'; return turned !== viewTurned === across ? b.depth : b.width }
  const row = groups(spots.map(s => s.v), Math.min(...spots.map(s => side(s.b, false))) * .6), col = groups(spots.map(s => s.u), Math.min(...spots.map(s => side(s.b, true))) * .5)
  const used = new Set<string>(); let clash = false
  for (const s of spots) { const p = { row: row(s.v), col: col(s.u) }, k = p.row + '|' + p.col; if (used.has(k)) clash = true; used.add(k); at.set(s.b.benchNumber, p) }
  // Staggered or turned benches do not form columns. Then every row is counted from the left.
  if (clash || spots.length < (Math.max(...[...at.values()].map(p => p.row)) + 1) * (Math.max(...[...at.values()].map(p => p.col)) + 1) * .5) { const byRow = new Map<number, typeof spots>(); for (const s of spots) { const r = row(s.v); byRow.set(r, [...(byRow.get(r) || []), s]) } for (const [r, list] of byRow) list.sort((a, b) => a.u - b.u).forEach((s, i) => at.set(s.b.benchNumber, { row: r, col: i })) }
  return { rows: Math.max(...[...at.values()].map(p => p.row)) + 1, cols: Math.max(...[...at.values()].map(p => p.col)) + 1, at }
}
/** The seats of a bench from left to right as seen from the back of the room. */
export const seatsAcross = (room: SeatingRoom, bench: BenchRec) => [...bench.seats].map(s => ({ s, ...toView(room.meta.front, s.xm, s.zm) })).sort((a, b) => a.u - b.u || a.v - b.v).map(x => x.s)

/** More bench columns than this do not stay readable on one sheet, so a hall continues below. */
const WIDE = 8
const time = (s: SeatedStudent) => clock(s.start) + ' to ' + clock(s.end)
const bench = (rooms: Map<string, SeatingRoom>, s: SeatedStudent) => rooms.get(s.roomId)?.benches.find(b => b.benchNumber === s.benchNumber)
const seatLabel = (rooms: Map<string, SeatingRoom>, s: SeatedStudent) => bench(rooms, s)?.seats.find(x => x.seat === s.seat)?.label ?? String(s.seat)
const NONE = 'There are no seats for this selection.'

/** The list for the notice board: one page for each class and paper. */
export function studentAllotment(rooms: SeatingRoom[], seats: SeatedStudent[], ctx: SeatingContext): SchoolDoc | string {
  if (!seats.length) return NONE
  const map = new Map(rooms.map(r => [r.id, r])), groupsOf = new Map<string, SeatedStudent[]>()
  for (const s of seats) { const k = [s.date, s.start, s.standard, s.section, s.subject].join('|'); groupsOf.set(k, [...(groupsOf.get(k) || []), s]) }
  const sections: DocSection[] = [...groupsOf.values()].sort((a, b) => (a[0].date + a[0].start).localeCompare(b[0].date + b[0].start) || byStandard(a[0].standard, b[0].standard) || natural(a[0].section, b[0].section)).map(list => ({
    name: className(list[0].standard, list[0].section) + ' ' + day(list[0].date).slice(0, 6), blocks: [
      { kind: 'facts', items: [['Examination', ctx.examName], ['Class', className(list[0].standard, list[0].section)], ['Subject', list[0].subject], ['Exam date', day(list[0].date) + ', ' + weekday(list[0].date)], ['Time', time(list[0])], ['Students', list.length]] },
      { kind: 'table', head: ['Roll no.', 'Student', 'Room', 'Bench', 'Seat', 'Seat code'], rows: list.sort((a, b) => natural(a.roll, b.roll)).map(s => [s.roll, s.name, map.get(s.roomId)?.name || '', bench(map, s)?.label ?? s.benchNumber, seatLabel(map, s), s.seatRef]) },
    ],
  }))
  return { title: 'Student seating allotment', academicYear: ctx.academicYear, filters: [ctx.filters, ctx.status].filter(Boolean).join(' · '), fileName: 'Student seating ' + ctx.examName, orientation: 'portrait', sections }
}

/** The sheet for the invigilator: the room as it is built, then the signature list. */
export function invigilatorSheets(rooms: SeatingRoom[], seats: SeatedStudent[], ctx: SeatingContext): SchoolDoc | string {
  if (!seats.length) return NONE
  const groupsOf = new Map<string, SeatedStudent[]>()
  for (const s of seats) { const k = [s.date, s.start, s.end, s.roomId].join('|'); groupsOf.set(k, [...(groupsOf.get(k) || []), s]) }
  const sections: DocSection[] = [...groupsOf.values()].flatMap(list => { const room = rooms.find(r => r.id === list[0].roomId); return room ? [{ room, list }] : [] }).sort((a, b) => (a.list[0].date + a.list[0].start).localeCompare(b.list[0].date + b.list[0].start) || natural(a.room.name, b.room.name)).map(({ room, list }) => {
    const grid = benchGrid(room), classes = [...new Set(list.map(s => className(s.standard, s.section) + ', ' + s.subject))].sort(natural), at = new Map(list.map(s => [s.benchNumber + '#' + s.seat, s])), duty = ctx.duty(list[0]), parts = Array.from({ length: Math.ceil(grid.cols / WIDE) }, (_, i) => i * WIDE), where = locationLines(room)
    const benches: Bench[] = room.benches.map(b => ({ label: 'Bench ' + b.label, ...grid.at.get(b.benchNumber)!, lines: seatsAcross(room, b).map(s => { const x = at.get(b.benchNumber + '#' + s.seat); return x ? x.roll + ' ' + x.name + ' (' + className(x.standard.replace(/^Standard /, ''), x.section) + ')' : b.available && s.available ? 'Empty' : 'Not in use' }) }))
    return { name: room.name + ' ' + day(list[0].date).slice(0, 6), blocks: [
      { kind: 'facts', items: [['Room', where.room], ['Building and floor', [room.meta.buildingName || room.meta.buildingCode, where.floor].filter(Boolean).join(', ')], ['Examination', ctx.examName], ['Date and time', day(list[0].date) + ', ' + time(list[0])], ['Classes', classes.join('; ')], ['Total students', list.length], ['Invigilator', duty.invigilator || 'Not assigned'], ['Exam supervisor', duty.supervisor]] },
      ...parts.flatMap((from): Block[] => [...(parts.length > 1 ? [{ kind: 'text' as const, tone: 'heading' as const, text: 'Bench columns ' + (from + 1) + ' to ' + Math.min(grid.cols, from + WIDE) + ' of ' + grid.cols + ', from the left' }] : []), { kind: 'benches', rows: grid.rows, cols: Math.min(WIDE, grid.cols - from), benches: benches.filter(b => b.col >= from && b.col < from + WIDE).map(b => ({ ...b, col: b.col - from })), front: 'FRONT OF THE ROOM' }]),
      { kind: 'table', title: 'Attendance and signatures', head: ['Bench', 'Seat', 'Roll no.', 'Student', 'Class', 'Subject', 'Signature'], widths: [8, 7, 14, 27, 16, 14, 22], rows: room.benches.flatMap(b => seatsAcross(room, b).flatMap(s => { const x = at.get(b.benchNumber + '#' + s.seat); return x ? [[b.label, s.label, x.roll, x.name, className(x.standard, x.section), x.subject, '']] : [] })) },
      { kind: 'signatures', items: [{ role: 'Invigilator', name: duty.invigilator }, { role: 'Exam supervisor', name: duty.supervisor }] },
    ] }
  })
  return { title: 'Invigilator seating sheet', academicYear: ctx.academicYear, filters: [ctx.filters, ctx.status].filter(Boolean).join(' · '), fileName: 'Invigilator sheets ' + ctx.examName, orientation: 'landscape', sections }
}

/** One small page for each student with every paper and seat. */
export function seatSlips(rooms: SeatingRoom[], seats: SeatedStudent[], ctx: SeatingContext): SchoolDoc | string {
  if (!seats.length) return NONE
  const map = new Map(rooms.map(r => [r.id, r])), people = new Map<string, SeatedStudent[]>()
  for (const s of seats) people.set(s.studentId, [...(people.get(s.studentId) || []), s])
  if (people.size > 1500) return 'That would be ' + people.size + ' pages. Choose a standard in the filter first.'
  const sections: DocSection[] = [...people.values()].sort((a, b) => byStandard(a[0].standard, b[0].standard) || natural(a[0].section, b[0].section) || natural(a[0].roll, b[0].roll)).map(list => ({ name: list[0].name, blocks: [
    { kind: 'facts', items: [['Student', list[0].name], ['Roll no.', list[0].roll], ['Class', className(list[0].standard, list[0].section)], ['Examination', ctx.examName]] },
    { kind: 'table', head: ['Date', 'Time', 'Subject', 'Room', 'Bench', 'Seat'], widths: [19, 28, 17, 14, 12, 10], rows: list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).map(s => [day(s.date), time(s), s.subject, map.get(s.roomId)?.name || '', bench(map, s)?.label ?? s.benchNumber, seatLabel(map, s)]) },
    { kind: 'signatures', items: [{ role: 'Student' }, { role: 'Principal' }] },
  ] }))
  return { title: 'Exam seat slip', academicYear: ctx.academicYear, filters: ctx.status, fileName: 'Seat slips ' + ctx.examName, orientation: 'portrait', paper: 'a5', sections }
}
