import { gradeOf, type Mark, type Paper } from './shared'

export type Result = {
  student: string; standard: string; section: string; marks: Map<string, Mark>
  got: number; max: number; percent: number; grade: string
  /** papers of the class that already have marks, and how many of them this student has */
  papers: number; entered: number
  status: 'Pass' | 'Fail' | 'Incomplete'; failed: string[]; rank: number | null
}
export const passed = (m: Mark, p: Paper) => !m.is_absent && (m.marks_obtained ?? 0) >= p.pass_marks

/**
 * Results of one examination. An absent student gets 0 of the maximum and does not pass that paper.
 * Papers without any marks yet are left out of the total. Only students with every paper get a rank; equal percentages share it.
 */
export function results(papers: Paper[], marks: Mark[]): Result[] {
  const byPaper = new Map<string, Mark[]>(); for (const m of marks) { const l = byPaper.get(m.exam_schedule_id); if (l) l.push(m); else byPaper.set(m.exam_schedule_id, [m]) }
  const rows = new Map<string, Result>(), count = new Map<string, number>()
  for (const p of papers) {
    const list = byPaper.get(p.id); if (!list?.length) continue
    const cls = p.standard_name + '|' + p.section_name; count.set(cls, (count.get(cls) || 0) + 1)
    for (const m of list) {
      const key = cls + '|' + m.student_person_id
      const r: Result = rows.get(key) || { student: m.student_person_id, standard: p.standard_name, section: p.section_name, marks: new Map(), got: 0, max: 0, percent: 0, grade: '', papers: 0, entered: 0, status: 'Pass' as const, failed: [], rank: null }
      r.marks.set(p.id, m); r.got += m.marks_obtained ?? 0; r.max += p.max_marks; r.entered++
      if (!passed(m, p)) r.failed.push(p.subject_name)
      rows.set(key, r)
    }
  }
  const all = [...rows.values()]
  for (const r of all) {
    r.papers = count.get(r.standard + '|' + r.section) || 0; r.got = Math.round(r.got * 100) / 100
    r.percent = r.max ? r.got / r.max * 100 : 0; r.grade = gradeOf(r.percent); r.status = r.entered < r.papers ? 'Incomplete' : r.failed.length ? 'Fail' : 'Pass'
  }
  return all
}
/** Ranks the given results among each other and returns them best first. */
export function ranked(list: Result[]): Result[] {
  const order = [...list].sort((a, b) => Number(a.status === 'Incomplete') - Number(b.status === 'Incomplete') || b.percent - a.percent)
  let rank = 0
  order.forEach((r, i) => { if (r.status === 'Incomplete') { r.rank = null; return } if (i === 0 || Math.abs(r.percent - order[i - 1].percent) > 1e-9) rank = i + 1; r.rank = rank })
  return order
}
export type SubjectSummary = { subject: string; students: number; absent: number; average: number; highest: number; passPercent: number }
export function subjectSummaries(papers: Paper[], marks: Mark[]): SubjectSummary[] {
  const map = new Map<string, { paper: Paper; mark: Mark }[]>(), byId = new Map(papers.map(p => [p.id, p]))
  for (const m of marks) { const p = byId.get(m.exam_schedule_id); if (p) map.set(p.subject_name, [...(map.get(p.subject_name) || []), { paper: p, mark: m }]) }
  return [...map].map(([subject, l]) => { const share = l.map(x => (x.mark.marks_obtained ?? 0) / x.paper.max_marks * 100); return { subject, students: l.length, absent: l.filter(x => x.mark.is_absent).length, average: share.reduce((t, v) => t + v, 0) / l.length, highest: Math.max(...share), passPercent: l.filter(x => passed(x.mark, x.paper)).length / l.length * 100 } }).sort((a, b) => a.subject.localeCompare(b.subject))
}
