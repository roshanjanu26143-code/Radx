import { gradeOf } from '../features/exams/grades'

export type Paper = { id: string; subject: string; date: string; max: number; pass: number; ready: boolean; mark: number | null; absent: boolean; missing: boolean; remark: string | null }
export type Exam = { id: string; name: string; type: string; year: string; start: string; end: string; standard: string; section: string; released_at: string; report_card: boolean; papers: Paper[] }
export type Summary = { rows: Paper[]; got: number; max: number; percent: number; grade: string; status: 'Pass' | 'Fail' | 'Incomplete'; complete: boolean; open: number }

export const passed = (p: Paper) => !p.absent && p.mark !== null && p.mark >= p.pass
/**
 * The same rules as Student Performance: an absent student gets 0 of the maximum. A mark that is not there is never counted as
 * anything, and without every mark there is no grade, no pass and no fail.
 */
export function summary(e: Exam): Summary {
  const rows = e.papers.filter(p => p.ready && !p.missing), got = Math.round(rows.reduce((n, p) => n + (p.mark ?? 0), 0) * 100) / 100, max = rows.reduce((n, p) => n + p.max, 0), open = e.papers.length - rows.length, percent = max ? got / max * 100 : 0
  const complete = open === 0 && rows.length > 0
  return { rows, got, max, percent, grade: complete ? gradeOf(percent) : '', status: !complete ? 'Incomplete' : rows.every(passed) ? 'Pass' : 'Fail', complete, open }
}
export const share = (v: number) => Math.round(v * 10) / 10 + '%'
