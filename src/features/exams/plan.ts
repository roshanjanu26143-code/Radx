import { addMinutes, className, day, hhmm, isoDate, minutes, type Paper } from './shared'

/** One line of the schedule editor: a paper that several sections of a standard write together. */
export type Line = { key: string; standard: string; subject: string; sections: string[]; date: string; start: string; end: string; max: number; pass: number; note: string }
export type Slot = { start: string; minutes: number }
export type PlanProblem = { key: string; message: string }

let next = 0
export const lineKey = () => 'l' + ++next

/** Papers with the same date, time and marks become one line. */
export function toLines(papers: Paper[]): Line[] {
  const map = new Map<string, Line>()
  for (const p of papers) {
    const id = [p.standard_name, p.subject_name, p.exam_date, p.start_time, p.end_time, p.max_marks, p.pass_marks, p.instructions || ''].join('|'), found = map.get(id)
    if (found) found.sections.push(p.section_name)
    else map.set(id, { key: lineKey(), standard: p.standard_name, subject: p.subject_name, sections: [p.section_name], date: p.exam_date, start: hhmm(p.start_time), end: hhmm(p.end_time), max: p.max_marks, pass: p.pass_marks, note: p.instructions || '' })
  }
  return [...map.values()]
}
export const toPapers = (lines: Line[]) => lines.flatMap(l => (l.sections.length ? l.sections : ['']).map(section => ({ standard: l.standard, section, subject: l.subject, exam_date: l.date, start_time: l.start || null, end_time: l.end || null, max_marks: l.max, pass_marks: l.pass, instructions: l.note || null })))

/** The days papers can be written on: no Sundays, and none of the days off. */
export function examDays(start: string, end: string, off: string[]): string[] {
  const days: string[] = []
  if (!start || !end) return days
  for (const d = new Date(start + 'T00:00:00'), last = new Date(end + 'T00:00:00'); d <= last && days.length < 220; d.setDate(d.getDate() + 1)) if (d.getDay() !== 0 && !off.includes(isoDate(d))) days.push(isoDate(d))
  return days
}

/**
 * Gives every paper a date and time, standard by standard. Lines that share a section never land in the same slot,
 * papers are spread over the whole period, and lines of different sections of one standard may share a slot.
 */
export function arrange(lines: Line[], days: string[], slots: Slot[]): { lines: Line[]; missing: Line[] } {
  const all = days.flatMap(date => slots.map(slot => ({ date, slot }))), missing: Line[] = [], out = new Map<string, Line>()
  for (const standard of new Set(lines.map(l => l.standard))) {
    const mine = lines.filter(l => l.standard === standard), rounds: Line[][] = []
    for (const line of mine) {
      const fits = rounds.find(r => r.every(o => o.subject === line.subject ? !o.sections.some(s => line.sections.includes(s)) : o.sections.length > 0 && line.sections.length > 0 && !o.sections.some(s => line.sections.includes(s))))
      if (fits) fits.push(line); else rounds.push([line])
    }
    // with one paper a day there is room for rest days in between; with several slots fill the days in order
    const step = slots.length === 1 && rounds.length > 1 && rounds.length <= days.length ? (days.length - 1) / (rounds.length - 1) : 1, gap = Math.min(step, 2)
    rounds.forEach((round, i) => {
      const place = all[Math.floor(i * gap)]
      for (const line of round) { if (place) out.set(line.key, { ...line, date: place.date, start: place.slot.start, end: addMinutes(place.slot.start, place.slot.minutes) }); else { missing.push(line); out.set(line.key, line) } }
    })
  }
  return { lines: lines.map(l => out.get(l.key)!), missing }
}

/** The checks that need no server. The server repeats them and also looks at other published exams. */
export function planProblems(lines: Line[], start: string, end: string): PlanProblem[] {
  const list: PlanProblem[] = [], who = (l: Line) => l.subject + ' for ' + className(l.standard, l.sections.filter(Boolean).join(', '))
  for (const l of lines) {
    if (!l.date) list.push({ key: l.key, message: who(l) + ' has no date.' })
    else if ((start && l.date < start) || (end && l.date > end)) list.push({ key: l.key, message: who(l) + ' is on ' + day(l.date) + ', outside the exam dates.' })
    if (!l.start || !l.end) list.push({ key: l.key, message: who(l) + ' has no start or end time.' })
    else if (minutes(l.end) <= minutes(l.start)) list.push({ key: l.key, message: who(l) + ' ends before it starts.' })
    if (!(l.max > 0) || !(l.pass >= 0) || l.pass > l.max) list.push({ key: l.key, message: who(l) + ' needs a pass mark that is not above the maximum.' })
  }
  lines.forEach((a, i) => lines.slice(i + 1).forEach(b => {
    if (a.standard !== b.standard) return
    const shared = (a.sections.length ? a.sections : ['']).filter(s => (b.sections.length ? b.sections : ['']).includes(s)); if (!shared.length) return
    const cls = className(a.standard, shared.filter(Boolean).join(', '))
    if (a.subject === b.subject) { list.push({ key: a.key, message: a.subject + ' is listed twice for ' + cls + '.' }, { key: b.key, message: '' }); return }
    if (a.date && a.date === b.date && a.start && b.start && a.end && b.end && minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end)) list.push({ key: a.key, message: cls + ' has ' + a.subject + ' and ' + b.subject + ' at the same time on ' + day(a.date) + '.' }, { key: b.key, message: '' })
  }))
  return list
}
