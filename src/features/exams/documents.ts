import type { DocSection, SchoolDoc } from '../documents'
import { byStandard, className, clock, day, length, natural, weekday, type Exam, type Paper } from './shared'

const time = (p: Paper) => clock(p.start_time) + ' to ' + clock(p.end_time)
const state = (exam: Exam) => exam.status === 'draft' ? 'Draft, not published' : ''
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')

/** One page for each class, the sheet that is given to students. */
export function classTimetables(exam: Exam, papers: Paper[], filters: string): SchoolDoc | string {
  if (!papers.length) return 'There are no papers for this selection.'
  const classes = [...new Set(papers.map(p => p.standard_name + '|' + p.section_name))].map(k => k.split('|')).sort((a, b) => byStandard(a[0], b[0]) || natural(a[1], b[1]))
  const sections: DocSection[] = classes.map(([standard, section]) => ({
    name: className(standard, section), blocks: [
      { kind: 'facts', items: [['Examination', exam.exam_name], ['Type', exam.exam_type], ['Class', className(standard, section)], ['Dates', day(exam.start_date) + ' to ' + day(exam.end_date)]] },
      { kind: 'table', head: ['Date', 'Day', 'Time', 'Duration', 'Subject', 'Max. marks', 'Pass marks'], rows: papers.filter(p => p.standard_name === standard && p.section_name === section).map(p => [day(p.exam_date), weekday(p.exam_date), time(p), length(p.start_time, p.end_time), p.subject_name, p.max_marks, p.pass_marks]) },
      ...(exam.instructions ? [{ kind: 'text' as const, text: 'Instructions', tone: 'heading' as const }, ...exam.instructions.split(/\n+/).filter(Boolean).map(text => ({ kind: 'text' as const, text }))] : []),
      { kind: 'signatures', items: [{ role: 'Exam in charge' }, { role: 'Principal' }] },
    ],
  }))
  return { title: 'Examination timetable', academicYear: exam.academic_year, filters: join(filters, state(exam)), fileName: exam.exam_name + ' timetable' + (classes.length === 1 ? ' ' + className(classes[0][0], classes[0][1]) : ''), orientation: 'portrait', sections }
}

/** All standards side by side, for the notice board and the staff room. */
export function wholeSchedule(exam: Exam, papers: Paper[], filters: string): SchoolDoc | string {
  if (!papers.length) return 'There are no papers for this selection.'
  const standards = [...new Set(papers.map(p => p.standard_name))].sort(byStandard), dates = [...new Set(papers.map(p => p.exam_date))].sort(), sections: DocSection[] = []
  for (let i = 0; i < standards.length; i += 7) {
    const part = standards.slice(i, i + 7)
    sections.push({ name: part.length === 1 ? part[0] : part[0] + ' to ' + part[part.length - 1], blocks: [{ kind: 'facts', items: [['Examination', exam.exam_name], ['Type', exam.exam_type], ['Dates', day(exam.start_date) + ' to ' + day(exam.end_date)]] }, { kind: 'table', grid: true, head: ['Date', ...part], rows: dates.filter(d => papers.some(p => p.exam_date === d && part.includes(p.standard_name))).map(d => [day(d) + '\n' + weekday(d), ...part.map(s => cellLines(papers.filter(p => p.exam_date === d && p.standard_name === s), papers.filter(p => p.standard_name === s)).map(l => l.subject + (l.sections ? ' (' + l.sections + ')' : '') + '\n' + l.time).join('\n'))]) }] })
  }
  return { title: 'Examination schedule', academicYear: exam.academic_year, filters: join(filters, state(exam)), fileName: exam.exam_name + ' schedule', orientation: standards.length > 3 ? 'landscape' : 'portrait', sections }
}

/** Papers of one standard on one day. Sections are named only when the paper is not for all of them. */
export function cellLines(papers: Paper[], ofStandard: Paper[]): { key: string; subject: string; sections: string; time: string }[] {
  const all = new Set(ofStandard.map(p => p.section_name)), map = new Map<string, Paper[]>()
  for (const p of papers) { const k = p.subject_name + '|' + p.start_time + '|' + p.end_time; map.set(k, [...(map.get(k) || []), p]) }
  return [...map.values()].sort((a, b) => (a[0].start_time || '').localeCompare(b[0].start_time || '') || natural(a[0].section_name, b[0].section_name)).map(l => ({ key: l[0].id, subject: l[0].subject_name, sections: l.length === all.size ? '' : l.map(p => p.section_name).filter(Boolean).sort(natural).join(', '), time: time(l[0]) }))
}
