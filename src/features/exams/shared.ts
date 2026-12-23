import { supabase } from '../../lib/supabase'
import { pageAll } from '../../lib/pageAll'

export type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
export type ExamClass = { standard: string; section: string }
export type Exam = { id: string; academic_year: string; exam_name: string; exam_type: string; start_date: string; end_date: string; classes: ExamClass[]; instructions: string | null; status: 'draft' | 'published'; published_at: string | null; reopen_reason: string | null }
export type Paper = { id: string; exam_id: string; academic_year: string; exam_name: string; standard_name: string; section_name: string; subject_name: string; exam_date: string; start_time: string | null; end_time: string | null; max_marks: number; pass_marks: number; instructions: string | null; is_published: boolean; marks_submitted_at: string | null }
export type Problem = { kind: string; message: string; paper: string | null; other: string | null }

export const EXAM_TYPES = ['Unit Test', 'Monthly Test', 'Quarterly', 'Half Yearly', 'Annual', 'Pre-Board', 'Practical', 'Other']
export const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
/** LKG and UKG come before Standard 1. */
export const byStandard = (a: string, b: string) => Number(/^standard/i.test(a)) - Number(/^standard/i.test(b)) || natural(a, b)
export const sectionsOf = (s?: Standard) => !s ? [] : s.sections?.length ? s.sections : [...new Set(Object.values(s.groupSections || {}).flat())]
export const className = (standard: string, section: string) => section ? standard + ' ' + section : standard
export const hhmm = (t: string | null | undefined) => (t || '').slice(0, 5)
export const clock = (t: string | null | undefined) => { const v = hhmm(t); if (!v) return '—'; const [h, m] = v.split(':').map(Number); return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' am' : ' pm') }
export const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
export const addMinutes = (t: string, n: number) => { const v = minutes(t) + n; return v >= 1440 ? '' : String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0') }
export const length = (start: string | null, end: string | null) => { if (!start || !end) return '—'; const n = minutes(hhmm(end)) - minutes(hhmm(start)); return n <= 0 ? '—' : [Math.floor(n / 60) && Math.floor(n / 60) + ' h', n % 60 && n % 60 + ' min'].filter(Boolean).join(' ') }
export const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
export const weekday = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long' })
export const isoDate = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')

export const GRADES: [number, string][] = [[90, 'A1'], [80, 'A2'], [70, 'B1'], [60, 'B2'], [50, 'C1'], [40, 'C2'], [35, 'D'], [0, 'E']]
export const gradeOf = (percent: number) => GRADES.find(([min]) => percent >= min)?.[1] || 'E'

export const loadExams = (schoolId: string) => pageAll<Exam>((a, b) => supabase.from('school_exams').select('id,academic_year,exam_name,exam_type,start_date,end_date,classes,instructions,status,published_at,reopen_reason').eq('school_id', schoolId).order('start_date', { ascending: false }).order('id').range(a, b))
export const loadPapers = async (schoolId: string, examIds?: string[]) => (await pageAll<Paper>((a, b) => {
  const q = supabase.from('school_exam_schedules').select('id,exam_id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time,max_marks,pass_marks,instructions,is_published,marks_submitted_at').eq('school_id', schoolId)
  return (examIds ? q.in('exam_id', examIds) : q).order('exam_date').order('start_time').order('id').range(a, b)
})).map(p => ({ ...p, max_marks: Number(p.max_marks), pass_marks: Number(p.pass_marks) }))

export type Mark = { exam_schedule_id: string; student_person_id: string; marks_obtained: number | null; is_absent: boolean; remarks: string | null; updated_at: string }
const MARK = 'exam_schedule_id,student_person_id,marks_obtained,is_absent,remarks,updated_at'
const tidy = (rows: Mark[]) => rows.map(m => ({ ...m, marks_obtained: m.marks_obtained === null ? null : Number(m.marks_obtained) }))
/** Ids travel in the address of the request, so they are sent in groups. */
export async function loadMarks(schoolId: string, paperIds: string[]): Promise<Mark[]> {
  const groups: string[][] = []; for (let i = 0; i < paperIds.length; i += 60) groups.push(paperIds.slice(i, i + 60))
  return tidy((await Promise.all(groups.map(ids => pageAll<Mark>((a, b) => supabase.from('school_exam_marks').select(MARK).eq('school_id', schoolId).in('exam_schedule_id', ids).order('id').range(a, b))))).flat())
}
export const loadStudentMarks = async (schoolId: string, studentId: string) => tidy(await pageAll<Mark>((a, b) => supabase.from('school_exam_marks').select(MARK).eq('school_id', schoolId).eq('student_person_id', studentId).order('id').range(a, b)))
