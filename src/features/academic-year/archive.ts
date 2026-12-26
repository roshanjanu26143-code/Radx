import type { SchoolDoc, SchoolIdentity } from '../documents'
import { schoolIdentity } from '../documents/school'
import { byStandard, className, natural } from '../exams/shared'
import { supabase } from '../../lib/supabase'
import { archive, call, type Backup, type Year } from './api'

/**
 * Builds, checks, stores and opens the packages of an academic year. Everything readable stays in this browser: the package is encrypted
 * here (AES-256, a normal ZIP that 7-Zip opens) before the first byte leaves, and the password is never sent or saved.
 */
type Row = Record<string, unknown>
type Set_ = { name: string; category: string; label: string }
type PageInfo = { text: string; rows: number; sha256: string; next: string | null }
type FileEntry = { path: string; sha256: string; size: number; dataset?: string; after?: string; rows?: number; bucket?: string; source?: string }
export type Manifest = {
  format: 'radx-academic-archive'; format_version: 1; backup_id: string; school_id: string; school_name: string; academic_year: string; starts_on: string; ends_on: string; created_at: string; archive_version: number; app: string
  verification: { status: string; note: string }; record_counts: Record<string, number>; total_records: number; supporting_documents: number; not_included: string[]; files: FileEntry[]
}
export type Step = { label: string; at: number; of: number }
export type Say = (step: Step) => void

export const CATEGORIES: { key: string; label: string }[] = [
  { key: 'students', label: 'Student Information' }, { key: 'teachers', label: 'Teacher Information' }, { key: 'staff', label: 'Staff Information' }, { key: 'attendance', label: 'Attendance Records' }, { key: 'examination', label: 'Examination Records' }, { key: 'marks', label: 'Marks and Results' },
  { key: 'fees', label: 'Fee and Finance Records' }, { key: 'transport', label: 'Transport Records' }, { key: 'timetable', label: 'Timetable' }, { key: 'reports', label: 'Academic Reports' }, { key: 'audit', label: 'Audit Logs' },
]
const PART = 20 * 1024 * 1024
const enc = new TextEncoder()
export const sha256 = async (b: BufferSource) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('')
const str = (v: unknown) => v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)

/** 25 characters without look-alikes: 125 random bits. */
export function newPassword() {
  const letters = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', b = crypto.getRandomValues(new Uint8Array(25))
  return [...b].map((x, i) => (i && i % 5 === 0 ? '-' : '') + letters[x % 32]).join('')
}

// ---------- readable files ----------
/** A cell that starts like a formula is marked as text, so a spreadsheet never runs what somebody typed into a form. */
const cell = (v: unknown) => { let t = str(v); if (/^[=@\t\r]|^[+-](?![\d.,\s]*$)/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t }
export const csv = (head: string[], rows: unknown[][]) => '\ufeff' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'
function rowsCsv(name: string, rows: Row[]) {
  if (name === 'attendance') return csv(['date', 'session', 'standard', 'section', 'teacher', 'student', 'status'], rows.flatMap(s => (s.marks as unknown[][]).map(m => [s.attendance_date, s.session_code, s.standard_name, s.section_name, s.teacher_person_id, m[1], m[2]])))
  const flat = rows.map(r => { const { details, school_id: _s, ...rest } = r; return typeof details === 'object' && details && !Array.isArray(details) ? { ...rest, ...Object.fromEntries(Object.entries(details as Row).map(([k, v]) => [k in rest ? 'details_' + k : k, v])) } : r.details === undefined ? rest : { ...rest, details } }) as Row[]
  const head = [...new Set(flat.flatMap(Object.keys))]
  return csv(head, flat.map(r => head.map(h => r[h])))
}

type Data = Record<string, Row[]>
const text = (r: Row, k: string) => str(r[k]), of = (r: Row, k: string) => str((r.details as Row | undefined)?.[k])
const day = (v: unknown) => str(v).slice(0, 10), rs = (n: number) => 'Rs. ' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const phone = (r: Row) => ['father_phone', 'mother_phone', 'guardian_phone', 'phone'].map(k => of(r, k)).find(Boolean) || ''
/** Name and class of each student in that year, not of today. */
function people(d: Data) {
  const m = new Map<string, { id: string; name: string; adm: string; std: string; sec: string; group: string; roll: string; outcome: string; row: Row }>()
  for (const s of d.students || []) m.set(text(s, 'person_id'), { id: text(s, 'person_id'), name: text(s, 'full_name'), adm: of(s, 'admission_number') || text(s, 'person_id'), std: of(s, 'joining_standard') || of(s, 'standard'), sec: of(s, 'section'), group: of(s, 'academic_group'), roll: of(s, 'roll_number'), outcome: of(s, 'status') || 'Studying', row: s })
  for (const y of d.year_students || []) m.set(text(y, 'person_id'), { id: text(y, 'person_id'), name: text(y, 'full_name'), adm: text(y, 'admission_number'), std: text(y, 'standard'), sec: text(y, 'section'), group: text(y, 'group_name'), roll: text(y, 'roll_number'), outcome: text(y, 'outcome').replace('_', ' '), row: y })
  return [...m.values()].sort((a, b) => byStandard(a.std, b.std) || natural(a.sec, b.sec) || a.name.localeCompare(b.name))
}
type Table = { name: string; head: string[]; rows: (string | number)[][] }
/** The report of one category. Excel, PDF and CSV are made from the same tables. */
export function tables(category: string, d: Data): Table[] {
  const all = people(d), who = new Map(all.map(p => [p.id, p])), name = (id: unknown) => who.get(str(id))?.name || str(id), cls = (id: unknown) => { const p = who.get(str(id)); return p ? className(p.std, p.sec) : '' }
  const staff = new Map([...(d.teachers || []), ...(d.staff || [])].map(t => [text(t, 'person_id'), text(t, 'full_name')])), by = <T,>(l: T[], k: (x: T) => string) => l.slice().sort((a, b) => natural(k(a), k(b)))
  switch (category) {
    case 'students': return [{ name: 'Students', head: ['Admission no.', 'Student', 'Standard', 'Section', 'Group', 'Roll no.', 'Date of birth', 'Parent', 'Phone', 'Result of the year'], rows: all.map(p => [p.adm, p.name, p.std, p.sec, p.group, p.roll, of(p.row, 'dob') || of(p.row, 'date_of_birth'), of(p.row, 'father_name') || of(p.row, 'mother_name') || of(p.row, 'guardian_name'), phone(p.row), p.outcome]) }]
    case 'teachers': return [{ name: 'Teachers', head: ['ID', 'Teacher', 'Phone', 'Email', 'Subject', 'Allotted classes'], rows: by(d.teachers || [], t => text(t, 'full_name')).map(t => [text(t, 'person_id'), text(t, 'full_name'), phone(t), of(t, 'email'), of(t, 'experience_subject') || of(t, 'subject'), (d.teacher_allotments || []).filter(a => a.teacher_person_id === t.person_id && a.is_active).map(a => className(text(a, 'standard_name'), text(a, 'section_name')) + ' ' + (text(a, 'subject_name') || 'class teacher')).join('; ')]) }]
    case 'staff': return [{ name: 'Staff', head: ['ID', 'Name', 'Type', 'Role', 'Phone', 'Email'], rows: by(d.staff || [], t => text(t, 'full_name')).map(t => [text(t, 'person_id'), text(t, 'full_name'), text(t, 'record_type'), of(t, 'work_role'), phone(t), of(t, 'email')]) }]
    case 'attendance': {
      const months = new Map<string, Map<string, [number, number]>>(), seen = new Set<string>(), classes = new Map<string, [number, number, number]>()
      for (const s of d.attendance || []) { const m = day(s.attendance_date).slice(0, 7), c = className(text(s, 'standard_name'), text(s, 'section_name')), k = classes.get(c) || [0, 0, 0]; seen.add(m); k[0]++; for (const x of s.marks as string[][]) { const p = months.get(x[1]) || new Map(), n = p.get(m) || [0, 0], here = x[2] === 'PRESENT' ? 1 : 0; p.set(m, [n[0] + 1, n[1] + here]); months.set(x[1], p); k[1]++; k[2] += here } classes.set(c, k) }
      const list = [...seen].sort(), pc = (a: number, b: number) => a ? Math.round(b * 1000 / a) / 10 : 0
      const students = [...months].map(([id, m]) => { const t = [...m.values()].reduce((a, n) => [a[0] + n[0], a[1] + n[1]], [0, 0]); return { p: who.get(id), row: [who.get(id)?.adm || id, name(id), cls(id), t[0], t[1], pc(t[0], t[1]), ...list.map(x => m.has(x) ? m.get(x)![1] + '/' + m.get(x)![0] : '')] } }).sort((a, b) => byStandard(a.p?.std || '', b.p?.std || '') || natural(a.p?.sec || '', b.p?.sec || '') || str(a.row[1]).localeCompare(str(b.row[1])))
      const teachers = new Map<string, number>(); for (const t of d.teacher_attendance || []) teachers.set(text(t, 'teacher_person_id'), (teachers.get(text(t, 'teacher_person_id')) || 0) + 1)
      return [{ name: 'By student', head: ['Admission no.', 'Student', 'Class', 'Sessions', 'Present', '%', ...list.map(m => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }))], rows: students.map(s => s.row) }, { name: 'By class', head: ['Class', 'Sessions', 'Marks', 'Present', '%'], rows: [...classes].sort((a, b) => natural(a[0], b[0])).map(([c, k]) => [c, k[0], k[1], k[2], pc(k[1], k[2])]) }, { name: 'Teachers', head: ['ID', 'Teacher', 'Sessions checked in'], rows: [...teachers].map(([id, n]) => [id, staff.get(id) || id, n]) }]
    }
    case 'examination': return [{ name: 'Exam papers', head: ['Exam', 'Class', 'Subject', 'Date', 'Start', 'Maximum', 'Pass', 'Marks submitted'], rows: by(d.exam_papers || [], p => day(p.exam_date) + text(p, 'standard_name') + text(p, 'section_name')).map(p => [text(p, 'exam_name'), className(text(p, 'standard_name'), text(p, 'section_name')), text(p, 'subject_name'), day(p.exam_date), text(p, 'start_time').slice(0, 5), Number(p.max_marks), Number(p.pass_marks), p.is_published ? 'Yes' : 'No']) }]
    case 'marks': {
      const papers = new Map((d.exam_papers || []).map(p => [text(p, 'id'), p])), sum = new Map<string, { id: string; exam: string; got: number; max: number; failed: number; absent: number }>()
      const rows = (d.marks || []).map(m => { const p = papers.get(text(m, 'exam_schedule_id')) || {}, id = text(m, 'student_person_id'), k = id + '|' + text(p, 'exam_name'), s = sum.get(k) || { id, exam: text(p, 'exam_name'), got: 0, max: 0, failed: 0, absent: 0 }, got = Number(m.marks_obtained || 0); s.got += got; s.max += Number(p.max_marks || 0); if (m.is_absent) s.absent++; if (m.is_absent || got < Number(p.pass_marks || 0)) s.failed++; sum.set(k, s); return [s.exam, who.get(id)?.adm || id, name(id), className(text(p, 'standard_name'), text(p, 'section_name')), text(p, 'subject_name'), m.is_absent ? 'AB' : got, Number(p.max_marks || 0), text(m, 'remarks')] as (string | number)[] })
      return [{ name: 'Results', head: ['Exam', 'Admission no.', 'Student', 'Class', 'Total', 'Maximum', '%', 'Papers below pass', 'Absent'], rows: [...sum.values()].sort((a, b) => a.exam.localeCompare(b.exam) || natural(cls(a.id), cls(b.id)) || name(a.id).localeCompare(name(b.id))).map(s => [s.exam, who.get(s.id)?.adm || s.id, name(s.id), cls(s.id), s.got, s.max, s.max ? Math.round(s.got * 1000 / s.max) / 10 : 0, s.failed, s.absent]) }, { name: 'Marks', head: ['Exam', 'Admission no.', 'Student', 'Class', 'Subject', 'Marks', 'Maximum', 'Remarks'], rows: rows.sort((a, b) => natural(str(a[0]) + a[3] + a[2], str(b[0]) + b[3] + b[2])) }]
    }
    case 'fees': {
      const fees = (d.fee_structures || []).filter(f => f.is_active), paid = new Map<string, number>(), off = new Map<string, number>(), add = (m: Map<string, number>, r: Row, v: unknown) => { const k = r.student_person_id + '|' + r.fee_structure_id; m.set(k, (m.get(k) || 0) + Number(v)) }
      for (const p of d.fee_payments || []) add(paid, p, p.paid_amount); for (const x of d.fee_discounts || []) if (x.status === 'approved') add(off, x, x.discount_amount)
      const rows = all.map(p => { const mine = fees.filter(f => f.standard_name === 'All Standards' || f.standard_name === p.std), due = mine.reduce((n, f) => n + Number(f.amount), 0), o = mine.reduce((n, f) => n + (off.get(p.id + '|' + f.id) || 0), 0), g = mine.reduce((n, f) => n + (paid.get(p.id + '|' + f.id) || 0), 0); return [p.adm, p.name, className(p.std, p.sec), rs(due), rs(o), rs(g), rs(Math.max(due - o - g, 0))] })
      return [{ name: 'Fees by student', head: ['Admission no.', 'Student', 'Class', 'Fees', 'Discount', 'Paid', 'Balance'], rows }, { name: 'Payments', head: ['Date', 'Receipt', 'Student', 'Mode', 'Reference', 'Amount'], rows: by(d.fee_payments || [], p => day(p.paid_on) + text(p, 'receipt_number')).map(p => [day(p.paid_on), text(p, 'receipt_number'), name(p.student_person_id), text(p, 'payment_method'), text(p, 'transaction_reference'), rs(Number(p.paid_amount))]) }, { name: 'Fee structure', head: ['Standard', 'Fee', 'Amount', 'Due date', 'Active'], rows: (d.fee_structures || []).map(f => [text(f, 'standard_name'), text(f, 'fee_name'), rs(Number(f.amount)), day(f.due_date), f.is_active ? 'Yes' : 'No']) }]
    }
    case 'transport': { const r = new Map((d.routes || []).map(x => [x.id, text(x, 'route_name')])), b = new Map((d.buses || []).map(x => [x.id, text(x, 'registration_number')])), s = new Map((d.stops || []).map(x => [x.id, text(x, 'stop_name')])); return [{ name: 'Students on buses', head: ['Student', 'Class', 'Route', 'Bus', 'Stop', 'Monthly fee', 'From', 'To', 'Status'], rows: (d.bus_places || []).map(a => [name(a.student_person_id), cls(a.student_person_id), r.get(a.route_id) || '', b.get(a.bus_id) || '', s.get(a.pickup_stop_id) || '', str(a.monthly_fee), day(a.start_date), day(a.end_date), text(a, 'status')]) }, { name: 'Buses', head: ['Bus', 'Number', 'Seats', 'Route', 'Status'], rows: (d.buses || []).map(x => [text(x, 'registration_number'), text(x, 'bus_number'), str(x.capacity), r.get(x.route_id) || '', text(x, 'status')]) }] }
    case 'timetable': { const subj = new Map((d.subjects || []).map(x => [x.id, text(x, 'subject_name')])), days = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']; return [{ name: 'Timetable', head: ['Class', 'Day', 'Period', 'From', 'To', 'Subject', 'Teacher', 'Room'], rows: by(d.timetable || [], t => className(text(t, 'standard_name'), text(t, 'section_name')) + t.day_of_week + str(t.period_number).padStart(2, '0')).map(t => [className(text(t, 'standard_name'), text(t, 'section_name')), days[Number(t.day_of_week)] || str(t.day_of_week), Number(t.period_number), text(t, 'start_time').slice(0, 5), text(t, 'end_time').slice(0, 5), subj.get(t.subject_id) || '', staff.get(text(t, 'teacher_person_id')) || '', text(t, 'room_label')]) }, { name: 'Subjects', head: ['Standard', 'Group', 'Subject', 'Code', 'Type'], rows: by(d.subjects || [], s => text(s, 'standard_name') + text(s, 'subject_name')).map(s => [text(s, 'standard_name'), text(s, 'group_name'), text(s, 'subject_name'), text(s, 'subject_code'), text(s, 'subject_type')]) }] }
    case 'reports': { const c = new Map<string, number>(); for (const p of all) c.set(className(p.std, p.sec) || 'No class', (c.get(className(p.std, p.sec) || 'No class') || 0) + 1); return [{ name: 'Classes', head: ['Class', 'Students'], rows: [...c] }, { name: 'Promotion decisions', head: ['Student', 'From', 'To', 'Group', 'Decision', 'Reason'], rows: (d.promotions || []).map(p => [name(p.person_id), className(text(p, 'from_standard'), text(p, 'from_section')), className(text(p, 'to_standard'), text(p, 'to_section')), text(p, 'to_group'), text(p, 'status').replace('_', ' '), text(p, 'reason')]) }, { name: 'Announcements', head: ['Date', 'Title', 'Text', 'Sent to'], rows: (d.announcements || []).map(a => [day(a.created_at), text(a, 'title'), text(a, 'body'), text(a, 'audience_type')]) }] }
    default: return [{ name: 'Audit log', head: ['Time', 'By', 'Module', 'Action', 'On', 'Result', 'Details'], rows: (d.audit_logs || []).map(a => [new Date(text(a, 'created_at')).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), text(a, 'actor_email'), text(a, 'module'), text(a, 'action'), [text(a, 'entity_type'), text(a, 'entity_id')].filter(Boolean).join(' '), text(a, 'result'), str(a.details)]) }]
  }
}
/** Above this a PDF becomes unreadable and very slow; the complete list is then in Excel and CSV, and the PDF says so. */
const PDF_ROWS = 6000
const docOf = (label: string, year: string, t: Table[], pdf = false): SchoolDoc => ({ title: label, academicYear: year, fileName: label + ' ' + year, sections: t.map(x => ({ name: x.name, blocks: !x.rows.length ? [{ kind: 'text' as const, text: 'No records in this year.', tone: 'note' as const }] : pdf && x.rows.length > PDF_ROWS ? [{ kind: 'text' as const, text: x.rows.length + ' records. The complete list is in the Excel and CSV files.', tone: 'note' as const }] : [{ kind: 'table' as const, head: x.head, rows: x.rows }] })) })

// ---------- reading ----------
async function readSet(schoolId: string, job: string, name: string, page: (p: PageInfo, after: string) => Promise<void> | void) {
  for (let after = ''; ;) {
    let p: PageInfo | null = null
    for (let turn = 0; !p; turn++) try { p = await call<PageInfo>(schoolId, 'export_page', { p_job: job, p_dataset: name, p_after: after }) } catch (e) { if (turn > 2 || !/could not be reached|timeout/i.test((e as Error).message)) throw e; await new Promise(r => setTimeout(r, 1500 * (turn + 1))) }
    if (await sha256(enc.encode(p.text)) !== p.sha256) throw new Error('A page of ' + name + ' arrived damaged. Start the download again.')
    await page(p, after); if (!p.next) return; after = p.next
  }
}

// ---------- the package ----------
/** Collects the encrypted ZIP in parts of 20 MB. The browser keeps Blobs on disk when they are large. */
class Parts {
  parts: Blob[] = []; size = 0; private hold: Uint8Array[] = []; private held = 0
  stream = new WritableStream<Uint8Array>({ write: c => { for (let i = 0; i < c.length;) { const take = Math.min(PART - this.held, c.length - i); this.hold.push(c.slice(i, i + take)); this.held += take; this.size += take; i += take; if (this.held === PART) this.cut() } }, close: () => this.cut() })
  private cut() { if (this.held) { this.parts.push(new Blob(this.hold as BlobPart[])); this.hold = []; this.held = 0 } }
}
const lib = async () => { const z = await import('@zip.js/zip.js'); z.configure({ chunkSize: 512 * 1024 }); return z }
async function writer(password: string) {
  const z = await lib(), out = new Parts(), zip = new z.ZipWriter(out.stream, { password, encryptionStrength: 3, level: 6, bufferedWrite: false, useWebWorkers: true }), files: FileEntry[] = []
  return { out, files, add: async (path: string, body: string | Blob | Uint8Array, more: Partial<FileEntry> = {}) => { const b = typeof body === 'string' ? enc.encode(body) : body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : body; files.push({ path, sha256: await sha256(b as BufferSource), size: b.length, ...more }); await zip.add(path, new z.Uint8ArrayReader(b), /\.(jpe?g|png|webp|pdf|xlsx)$/i.test(path) ? { level: 0 } : {}) }, close: () => zip.close() }
}
async function report(school: SchoolIdentity, label: string, year: string, t: Table[], add: (path: string, b: string | Blob) => Promise<void>, folder: string) {
  const { buildExcel } = await import('../documents/excel'), { buildPdf } = await import('../documents/pdf')
  await add(folder + '/' + label + '.xlsx', buildExcel(docOf(label, year, t), school)); await add(folder + '/' + label + '.pdf', await buildPdf(docOf(label, year, t, true), school))
}
const README = (school: string, year: string) => `${school}, academic year ${year}\r\n\r\nreports\\   Excel and PDF reports for reading and printing\r\nrecords\\   every record as CSV, one file for each kind\r\ndocuments\\ admission documents and photos\r\ndata\\      the exact records, used by RADX Acadamix to restore\r\nmanifest.json lists every file with its SHA-256 hash and the record counts\r\n\r\nThis package is encrypted with AES-256. Open it with 7-Zip, WinRAR or RADX Acadamix. Without the password nobody can open it, not even RADX.\r\nIt holds personal data of students and staff. Keep it on a drive that only the school controls.\r\n`

export async function makeBackup(schoolId: string, year: string, withFiles: boolean, password: string, say: Say): Promise<Backup> {
  const job = await call<{ id: string; version: number; created_at: string; year: Year; counts: Record<string, number>; sets: Set_[] }>(schoolId, 'backup_start', { p_year: year, p_with_files: withFiles })
  try {
    const school = await schoolIdentity(schoolId), w = await writer(password), data: Data = {}, counts: Record<string, number> = {}, total = Object.values(job.counts).reduce((a, n) => a + n, 0); let done = 0
    await w.add('README.txt', README(school.name, year))
    for (const s of job.sets) {
      say({ label: 'Reading ' + s.label.toLowerCase(), at: done, of: Math.max(total, 1) }); const rows: Row[] = []; let n = 0
      await readSet(schoolId, job.id, s.name, async (p, after) => { n++; await w.add('data/' + s.name + '/' + String(n).padStart(5, '0') + '.json', p.text, { dataset: s.name, after, rows: p.rows }); for (const r of JSON.parse(p.text) as Row[]) rows.push(r); done += p.rows; say({ label: 'Reading ' + s.label.toLowerCase(), at: Math.min(done, total), of: Math.max(total, 1) }) })
      counts[s.name] = rows.length; data[s.name] = rows
      if (rows.length) await w.add('records/' + s.category + '/' + s.name + '.csv', rowsCsv(s.name, rows))
    }
    for (const [i, c] of CATEGORIES.entries()) { say({ label: 'Making the ' + c.label.toLowerCase() + ' report', at: i, of: CATEGORIES.length }); await report(school, c.label, year, tables(c.key, data), w.add, 'reports') }
    const list = withFiles ? await call<{ bucket: string; path: string; size: number }[]>(schoolId, 'backup_files', { p_job: job.id }) : [], gone: string[] = []
    for (const [i, f] of list.entries()) {
      say({ label: 'Adding documents and photos', at: i, of: list.length })
      const { data: blob } = await supabase.storage.from(f.bucket).download(f.path)
      if (!blob) { gone.push(f.bucket + '/' + f.path); continue }
      await w.add('documents/' + f.bucket + '/' + f.path.split('/').slice(1).join('/'), blob, { bucket: f.bucket, source: f.path })
    }
    if (gone.length) throw new Error(gone.length + ' of ' + list.length + ' documents could not be read, for example ' + gone[0] + '. Try again, or make the backup without documents.')
    const manifest: Manifest = { format: 'radx-academic-archive', format_version: 1, backup_id: job.id, school_id: schoolId, school_name: school.name, academic_year: year, starts_on: job.year.starts_on, ends_on: job.year.ends_on, created_at: job.created_at, archive_version: job.version, app: 'RADX Acadamix',
      verification: { status: 'Packed. Verification follows after storing.', note: 'A package cannot contain the result of its own check. The verification status of version ' + job.version + ' is in RADX Acadamix, and its verification report can be downloaded there.' },
      record_counts: counts, total_records: Object.values(counts).reduce((a, n) => a + n, 0), supporting_documents: list.length, not_included: withFiles ? [] : ['Admission documents and photos'], files: w.files.slice() }
    const count = w.files.length + 1; await w.add('manifest.json', JSON.stringify(manifest, null, 1)); await w.close()
    const { parts, size } = w.out
    await call(schoolId, 'backup_begin_upload', { p_id: job.id, p_manifest: { files: count, documents: list.length, manifest_sha256: w.files[w.files.length - 1].sha256, package_sha256: await sha256(enc.encode((await Promise.all(parts.map(async p => sha256(await p.arrayBuffer())))).join('')) ) }, p_size: size, p_parts: parts.length })
    for (const [i, p] of parts.entries()) {
      say({ label: 'Storing the encrypted package', at: i, of: parts.length })
      const link = await archive<{ path: string; token: string }>(schoolId, 'upload', { id: job.id, n: i + 1 })
      const { error } = await supabase.storage.from('academic-archives').uploadToSignedUrl(link.path, link.token, p, { upsert: true, contentType: 'application/octet-stream' })
      if (error) throw new Error('The encrypted package could not be stored: ' + error.message)
      await archive(schoolId, 'stored', { id: job.id, n: i + 1 })
    }
    return await verify(schoolId, job.id, year, password, count, say)
  } catch (e) { await call(schoolId, 'backup_failed', { p_id: job.id, p_error: (e as Error).message }).catch(() => undefined); throw e }
}

/** Fetches the stored parts again. Links are short-lived, so they are renewed when one has ended. */
async function fetchParts(schoolId: string, id: string, purpose: 'check' | 'download', say: Say, label: string) {
  let { urls } = await archive<{ urls: string[] }>(schoolId, purpose, { id }); const blobs: Blob[] = [], hashes: { n: number; size: number; sha256: string }[] = []
  for (let i = 0; i < urls.length; i++) {
    say({ label, at: i, of: urls.length })
    let r = await fetch(urls[i]).catch(() => null); if (!r?.ok) { urls = (await archive<{ urls: string[] }>(schoolId, purpose, { id })).urls; r = await fetch(urls[i]).catch(() => null) }
    if (!r?.ok) throw new Error('Part ' + (i + 1) + ' of the stored package could not be read.')
    const b = await r.arrayBuffer(); hashes.push({ n: i + 1, size: b.byteLength, sha256: await sha256(b) }); blobs.push(new Blob([b]))
  }
  return { blob: new Blob(blobs, { type: 'application/zip' }), hashes }
}

async function verify(schoolId: string, id: string, year: string, password: string, expected: number, say: Say): Promise<Backup> {
  const { blob, hashes } = await fetchParts(schoolId, id, 'check', say, 'Reading the stored package back')
  const open = await openPackage(blob, password), found = open.names.length, pages: { dataset: string; after: string; sha256: string; rows: number }[] = []; let missing = 0, damaged = 0
  for (const [i, f] of open.manifest.files.entries()) {
    say({ label: 'Checking every file', at: i, of: open.manifest.files.length })
    let b: Uint8Array | null = null; try { b = await open.read(f.path) } catch { damaged++; continue }
    if (!b) { missing++; continue }
    const h = await sha256(b as BufferSource); if (h !== f.sha256 || b.length !== f.size) damaged++
    if (f.dataset) { let rows = -1; try { rows = (JSON.parse(new TextDecoder().decode(b)) as unknown[]).length } catch { /* counted as damaged by its hash */ } pages.push({ dataset: f.dataset, after: f.after || '', sha256: h, rows }) }
  }
  await open.close(); say({ label: 'Confirming with the school records', at: 1, of: 1 })
  return call<Backup>(schoolId, 'backup_verify', { p_id: id, p_found: { school_id: open.manifest.school_id, year: open.manifest.academic_year, pages, parts: hashes, files: { expected, found, missing, damaged } } })
}

export async function openPackage(blob: Blob, password: string) {
  const z = await lib(), reader = new z.ZipReader(new z.BlobReader(blob), { password, useWebWorkers: true })
  let entries; try { entries = await reader.getEntries() } catch { throw new Error('This is not a backup package, or the file is damaged.') }
  const map = new Map(entries.map(e => [e.filename, e]))
  const read = async (path: string) => { const e = map.get(path); return e && 'getData' in e && e.getData ? await e.getData(new z.Uint8ArrayWriter()) : null }
  let raw: Uint8Array | null; try { raw = await read('manifest.json') } catch (e) { throw new Error(/password/i.test((e as Error).message) ? 'The password is not correct.' : 'The package is damaged.') }
  let manifest: Manifest | null = null; try { manifest = raw && JSON.parse(new TextDecoder().decode(raw)) } catch { /* below */ }
  if (manifest?.format !== 'radx-academic-archive') throw new Error('This file is not a RADX Acadamix backup.')
  return { manifest, names: [...map.keys()], read, close: () => reader.close() }
}

export async function downloadBackup(schoolId: string, b: Backup, say: Say) {
  const { blob } = await fetchParts(schoolId, b.id, 'download', say, 'Downloading the encrypted package')
  if (blob.size !== b.size) throw new Error('The download is not complete. Try again.')
  return blob
}
export async function copyOutside(schoolId: string, b: Backup, say: Say) {
  for (let n = 1; n <= (b.parts || 0); n++) { say({ label: 'Making the second copy', at: n - 1, of: b.parts! }); await archive(schoolId, 'copy', { id: b.id, n }) }
}

/** The verification report of one backup, with every check and hash. */
export const verificationDoc = (b: Backup, school: string, schoolId: string): SchoolDoc => ({ title: 'Backup verification report', academicYear: b.year, fileName: 'Verification report ' + b.year + ' version ' + b.version, sections: [{ name: 'Verification', blocks: [
  { kind: 'facts', items: [['School', school], ['School ID', schoolId], ['Academic year', b.year], ['Archive version', b.version], ['Created', new Date(b.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })], ['Created by', b.created_by], ['Status', b.status === 'verified' ? 'Verified on ' + new Date(b.verified_at!).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not verified'], ['Records', b.records.toLocaleString('en-IN')], ['Files', b.files ?? ''], ['Size', size(b.size)], ['Documents', b.with_files ? 'Included' : 'Not included'], ['Encryption', 'AES-256'], ['Second copy', b.copy?.ok ? b.copy.store : 'None']] },
  { kind: 'table', head: ['Check', 'Result', 'Found'], rows: (b.checks || []).map(c => [c.label, c.ok ? 'Passed' : 'Failed', c.detail]) }, { kind: 'text', text: 'SHA-256 of the stored parts, joined and hashed again: ' + (b.sha256 || ''), tone: 'note' }] }] })
export const size = (n: number | null) => n === null ? '—' : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : n < 1024 ** 3 ? (n / 1024 ** 2).toFixed(1) + ' MB' : (n / 1024 ** 3).toFixed(2) + ' GB'

// ---------- single categories ----------
export async function downloadCategories(schoolId: string, year: string, categories: string[], format: 'pdf' | 'xlsx' | 'csv' | 'zip', password: string, say: Say): Promise<{ blob: Blob; name: string }> {
  const job = await call<{ id: string; year: Year; sets: Set_[] }>(schoolId, 'export_start', { p_year: year, p_categories: categories, p_format: format }), school = await schoolIdentity(schoolId), data: Data = {}
  for (const [i, s] of job.sets.entries()) { say({ label: 'Reading ' + s.label.toLowerCase(), at: i, of: job.sets.length }); data[s.name] = []; await readSet(schoolId, job.id, s.name, p => { for (const r of JSON.parse(p.text) as Row[]) data[s.name].push(r) }) }
  const picked = CATEGORIES.filter(c => categories.includes(c.key)), name = (picked.length === 1 ? picked[0].label : 'Academic records') + ' ' + year
  say({ label: 'Making the file', at: 1, of: 1 })
  if (format === 'zip') {
    const w = await writer(password); await w.add('README.txt', README(school.name, year))
    for (const s of job.sets) if (categories.includes(s.category) && data[s.name].length) await w.add('records/' + s.category + '/' + s.name + '.csv', rowsCsv(s.name, data[s.name]))
    for (const c of picked) await report(school, c.label, year, tables(c.key, data), w.add, 'reports')
    await w.add('manifest.json', JSON.stringify({ format: 'radx-academic-export', school_id: schoolId, school_name: school.name, academic_year: year, created_at: new Date().toISOString(), categories, record_counts: Object.fromEntries(job.sets.filter(s => categories.includes(s.category)).map(s => [s.name, data[s.name].length])), verification: { status: 'Not a verified backup' }, files: w.files.slice() }, null, 1)); await w.close()
    return { blob: new Blob(w.out.parts, { type: 'application/zip' }), name: name + '.zip' }
  }
  const all = picked.flatMap(c => tables(c.key, data).map(t => ({ ...t, name: picked.length > 1 ? c.label + ', ' + t.name : t.name })))
  if (format === 'csv') return { blob: new Blob([all.map(t => (all.length > 1 ? cell(t.name) + '\r\n' : '') + csv(t.head, t.rows).slice(all.length > 1 ? 1 : 0)).join('\r\n')], { type: 'text/csv;charset=utf-8' }), name: name + '.csv' }
  const doc = docOf(name, year, all, format === 'pdf')
  return format === 'xlsx' ? { blob: (await import('../documents/excel')).buildExcel(doc, school), name: name + '.xlsx' } : { blob: await (await import('../documents/pdf')).buildPdf(doc, school), name: name + '.pdf' }
}

// ---------- restoring ----------
export type RestoreLine = { label: string; rows: number; added: number; refused: number; why?: string; kept?: boolean }
export type Opened = Awaited<ReturnType<typeof openPackage>>
/** First run with check = true: nothing is saved, the lines tell what is missing in the school. Then the same with false. */
export async function restore(schoolId: string, open: Opened, sets: { name: string; label: string }[], check: boolean, say: Say): Promise<{ lines: RestoreLine[]; files: number }> {
  const m = open.manifest; if (m.school_id !== schoolId) throw new Error('This backup belongs to another school (' + m.school_id + ').')
  // the package keeps the order in which records depend on each other: people first, then what belongs to them
  const pages = m.files.filter(f => f.dataset), lines = new Map<string, RestoreLine>()
  for (const [i, f] of pages.entries()) {
    say({ label: check ? 'Comparing with the school records' : 'Restoring missing records', at: i, of: pages.length })
    const b = await open.read(f.path); if (!b) throw new Error('A file is missing in the package: ' + f.path)
    const r = await call<{ rows: number; added: number; refused: number; why?: string; kept?: boolean }>(schoolId, 'restore_page', { p_id: m.backup_id, p_dataset: f.dataset, p_after: f.after || '', p_text: new TextDecoder().decode(b), p_check: check })
    const l = lines.get(f.dataset!) || { label: sets.find(s => s.name === f.dataset)?.label || f.dataset!, rows: 0, added: 0, refused: 0 }; l.rows += f.rows || 0; l.added += r.added; l.refused += r.refused; l.why ||= r.why; l.kept = r.kept; lines.set(f.dataset!, l)
  }
  const docs = m.files.filter(f => f.bucket && f.source), gone: FileEntry[] = []
  for (let i = 0; i < docs.length; i += 500) { const part = docs.slice(i, i + 500), miss = new Set((await call<{ path: string; bucket: string }[]>(schoolId, 'restore_files', { p_id: m.backup_id, p_files: part.map(f => ({ bucket: f.bucket, path: f.source })) })).map(f => f.bucket + '/' + f.path)); gone.push(...part.filter(f => miss.has(f.bucket + '/' + f.source))) }
  let files = 0
  if (!check) for (const [i, f] of gone.entries()) {
    say({ label: 'Restoring documents', at: i, of: gone.length }); const b = await open.read(f.path); if (!b || await sha256(b as BufferSource) !== f.sha256) continue
    const type = ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as Record<string, string>)[f.path.split('.').pop()!.toLowerCase()] || 'application/octet-stream'
    if (!(await supabase.storage.from(f.bucket!).upload(f.source!, new Blob([b as BlobPart], { type }), { contentType: type })).error) files++
  } else files = gone.length
  return { lines: [...lines.values()], files }
}
