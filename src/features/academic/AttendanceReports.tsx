import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { pageAll } from '../../lib/pageAll'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import type { Person } from '../peoples/types'
import { sessionLabel, SESSION_ORDER } from '../teacher-attendance/sessions'

type Session = { id: string; attendance_date: string; session_code: string; standard_name: string; section_name: string; teacher_person_id: string; submitted_at: string | null }
type Mark = { id: string; session_id: string; student_person_id: string; attendance_status: string }
type CheckIn = { id: string; attendance_date: string; session_code: string; teacher_person_id: string; checked_in_for_standard: string; checked_in_for_section: string; attendance_status: string; checked_in_at: string }
type Submission = { id: string; academic_year: string; report_period: string | null; standard_name: string; section_name: string; status: string; submitted_at: string; record_count: number; review_note: string | null }
const TABS = ['Registers', 'Students', 'Teachers', 'Monthly submission'] as const
const day = (v: string) => new Date(v + 'T00:00:00').toLocaleDateString('en-IN', { dateStyle: 'medium' })
const monthName = (v: string) => new Date(v + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const yearOf = (month: string) => { const [y, m] = month.split('-').map(Number), start = m >= 4 ? y : y - 1; return start + '-' + String(start + 1).slice(-2) }
const present = (m: Mark) => m.attendance_status.toUpperCase() === 'PRESENT'
const percent = (part: number, all: number) => all ? Math.round(part / all * 1000) / 10 + '%' : '—'
const byRoll = (a: { roll: string; name: string }, b: { roll: string; name: string }) => (a.roll || '~').localeCompare(b.roll || '~', undefined, { numeric: true }) || a.name.localeCompare(b.name)

/** Attendance history. Every number comes from the registers teachers submit through the QR attendance portal. */
export default function AttendanceReports({ schoolId, userRole, records, notify }: { schoolId: string; userRole: string; records: Person[]; notify: (message: string) => void }) {
  const now = new Date(), [month, setMonth] = useState(now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0'))
  const [standard, setStandard] = useState(''), [section, setSection] = useState(''), [date, setDate] = useState(''), [code, setCode] = useState('')
  const [sessions, setSessions] = useState<Session[]>([]), [marks, setMarks] = useState<Mark[]>([]), [checkIns, setCheckIns] = useState<CheckIn[]>([]), [submissions, setSubmissions] = useState<Submission[]>([])
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [busy, setBusy] = useState(false), [tab, setTab] = useState<typeof TABS[number]>('Registers'), [openId, setOpenId] = useState(''), [returning, setReturning] = useState<{ id: string; note: string } | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [y, m] = month.split('-').map(Number), from = month + '-01', to = month + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0')
      const [s, t, r] = await Promise.all([
        pageAll<Session>((a, b) => supabase.from('school_attendance_sessions').select('id,attendance_date,session_code,standard_name,section_name,teacher_person_id,submitted_at').eq('school_id', schoolId).gte('attendance_date', from).lte('attendance_date', to).order('attendance_date', { ascending: false }).order('id').range(a, b)),
        pageAll<CheckIn>((a, b) => supabase.from('school_teacher_attendance').select('id,attendance_date,session_code,teacher_person_id,checked_in_for_standard,checked_in_for_section,attendance_status,checked_in_at').eq('school_id', schoolId).gte('attendance_date', from).lte('attendance_date', to).order('attendance_date', { ascending: false }).order('id').range(a, b)),
        pageAll<Submission>((a, b) => supabase.from('school_academic_submissions').select('id,academic_year,report_period,standard_name,section_name,status,submitted_at,record_count,review_note').eq('school_id', schoolId).eq('submission_type', 'attendance_report').eq('report_period', month).order('submitted_at', { ascending: false }).order('id').range(a, b)),
      ])
      // Ids travel in the address of the request, so ask for a limited number of registers at a time.
      const groups: string[][] = []; for (let i = 0; i < s.length; i += 80) groups.push(s.slice(i, i + 80).map(x => x.id))
      const found: Mark[] = []
      for (let i = 0; i < groups.length; i += 4) found.push(...(await Promise.all(groups.slice(i, i + 4).map(ids => pageAll<Mark>((a, b) => supabase.from('school_attendance_marks').select('id,session_id,student_person_id,attendance_status').eq('school_id', schoolId).in('session_id', ids).order('id').range(a, b))))).flat())
      setSessions(s); setCheckIns(t); setSubmissions(r); setMarks(found); setError('')
    } catch (e) { setError((e as Error).message) }
    setLoading(false)
  }, [schoolId, month])
  useEffect(() => { void load() }, [load])

  const people = useMemo(() => new Map(records.map(p => [p.id, p])), [records])
  const nameOf = (id: string) => people.get(id)?.name || id
  const marksOf = useMemo(() => { const map = new Map<string, Mark[]>(); for (const m of marks) { const l = map.get(m.session_id); if (l) l.push(m); else map.set(m.session_id, [m]) } return map }, [marks])
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
  const standards = [...new Set([...sessions.map(s => s.standard_name), ...checkIns.map(c => c.checked_in_for_standard)])].sort(natural)
  const sections = [...new Set([...sessions.filter(s => !standard || s.standard_name === standard).map(s => s.section_name), ...checkIns.filter(c => !standard || c.checked_in_for_standard === standard).map(c => c.checked_in_for_section)])].sort(natural)
  const fields: FilterField[] = [
    { key: 'month', label: 'Month', type: 'month', value: month, onChange: v => { if (v) { setMonth(v); setDate('') } }, required: true },
    { key: 'date', label: 'Date', value: date, onChange: setDate, options: [{ value: '', label: 'All' }, ...[...new Set([...sessions.map(s => s.attendance_date), ...checkIns.map(c => c.attendance_date)])].sort().map(d => ({ value: d, label: day(d) }))] },
    { key: 'standard', label: 'Standard', value: standard, onChange: v => { setStandard(v); setSection('') }, options: [{ value: '', label: 'All' }, ...standards] },
    { key: 'section', label: 'Section', value: section, onChange: setSection, options: [{ value: '', label: 'All' }, ...sections] },
    { key: 'session', label: 'Session', value: code, onChange: setCode, options: [{ value: '', label: 'All' }, ...SESSION_ORDER.map(c => ({ value: c, label: sessionLabel(c) }))] },
  ]
  const pickS = (all: boolean) => sessions.filter(s => all || ((!standard || s.standard_name === standard) && (!section || s.section_name === section) && (!date || s.attendance_date === date) && (!code || s.session_code === code)))
  const pickT = (all: boolean) => checkIns.filter(c => all || ((!standard || c.checked_in_for_standard === standard) && (!section || c.checked_in_for_section === section) && (!date || c.attendance_date === date) && (!code || c.session_code === code)))
  const studentRows = (list: Session[]) => {
    const map = new Map<string, { id: string; name: string; roll: string; cls: string; present: number; all: number }>()
    for (const s of list) for (const m of marksOf.get(s.id) || []) {
      const p = people.get(m.student_person_id), key = m.student_person_id + '|' + s.standard_name + '|' + s.section_name, row = map.get(key) || { id: m.student_person_id, name: p?.name || m.student_person_id, roll: p?.details.roll_number || '', cls: s.standard_name + ' ' + s.section_name, present: 0, all: 0 }
      row.all++; if (present(m)) row.present++; map.set(key, row)
    }
    return [...map.values()].sort((a, b) => natural(a.cls, b.cls) || byRoll(a, b))
  }
  const visible = pickS(false), teachersIn = pickT(false), pupils = studentRows(visible), total = pupils.reduce((t, p) => t + p.all, 0), here = pupils.reduce((t, p) => t + p.present, 0)
  const base = { academicYear: yearOf(month) }, note = (scope: string) => scope === 'filtered' ? [monthName(month), describeFilters(fields)].filter(Boolean).join(' · ') : monthName(month)
  const registerRows = (id: string) => (marksOf.get(id) || []).map(m => ({ id: m.id, name: nameOf(m.student_person_id), admission: m.student_person_id, roll: people.get(m.student_person_id)?.details.roll_number || '', ok: present(m) })).sort(byRoll)

  const submit = async () => {
    const scoped = sessions.filter(s => s.standard_name === standard && s.section_name === section)
    if (!standard || !section) { setError('Choose one standard and one section in the filter first.'); return }
    if (!scoped.length) { setError('There are no registers for this section in ' + monthName(month) + '.'); return }
    setBusy(true); setError('')
    const row = { status: 'submitted', record_count: scoped.reduce((t, s) => t + (marksOf.get(s.id)?.length || 0), 0), source_session_ids: scoped.map(s => s.id) }
    // One report for each section and month: a returned one is sent again, not stored twice.
    const returned = submissions.find(s => s.standard_name === standard && s.section_name === section && s.status === 'returned')
    const { data, error: failed } = returned
      ? await supabase.from('school_academic_submissions').update({ ...row, submitted_at: new Date().toISOString(), reviewed_by: null, reviewed_at: null, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', returned.id).select('id')
      : await supabase.from('school_academic_submissions').insert({ ...row, school_id: schoolId, submission_type: 'attendance_report', academic_year: yearOf(month), report_period: month, standard_name: standard, section_name: section }).select('id')
    if (!failed && !data?.length) { setBusy(false); setError('You do not have the right to submit this report again.'); return }
    setBusy(false); if (failed) { setError(failed.code === '23505' ? 'The report of this section was already submitted for ' + monthName(month) + '.' : failed.message); return }
    notify('Monthly report submitted for review.'); await load()
  }
  const review = async (id: string, status: 'approved' | 'returned', text: string) => {
    setBusy(true); setError('')
    const { data } = await supabase.auth.getUser()
    const { error: failed } = await supabase.from('school_academic_submissions').update({ status, reviewed_by: data.user?.id, reviewed_at: new Date().toISOString(), review_note: text.trim() || null, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', id)
    setBusy(false); if (failed) { setError(failed.message); return }
    setReturning(null); notify(status === 'approved' ? 'Report approved.' : 'Report returned.'); await load()
  }

  const open = sessions.find(s => s.id === openId)
  if (open) {
    const rows = registerRows(open.id), ok = rows.filter(r => r.ok).length, facts: [string, string | number][] = [['Date', day(open.attendance_date)], ['Session', sessionLabel(open.session_code)], ['Taken by', nameOf(open.teacher_person_id)], ['Submitted', open.submitted_at ? new Date(open.submitted_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'], ['Present', ok], ['Absent', rows.length - ok]]
    return <DetailView title={open.standard_name + ' ' + open.section_name} subtitle={day(open.attendance_date) + ' · ' + sessionLabel(open.session_code)} back="Attendance reports" onBack={() => setOpenId('')}
      actions={<FilterPanel schoolId={schoolId} documents={[{ id: 'one', label: 'Attendance register', scopes: ['all'], build: () => tableDoc({ title: 'Attendance register', ...base, fileName: 'Register ' + open.standard_name + ' ' + open.section_name + ' ' + open.attendance_date, facts: [['Standard', open.standard_name + ' ' + open.section_name], ...facts], head: ['Roll no.', 'Admission no.', 'Student', 'Attendance'], rows: rows.map(r => [r.roll, r.admission, r.name, r.ok ? 'Present' : 'Absent']) }) }]}/>}>
      <Facts items={facts}/>
      <div className="pg-table"><table><thead><tr><th>Roll no.</th><th>Student</th><th>Attendance</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{r.roll || '—'}</td><td><b>{r.name}</b><small>{r.admission}</small></td><td><Badge tone={r.ok ? 'green' : 'red'}>{r.ok ? 'Present' : 'Absent'}</Badge></td></tr>)}</tbody></table></div>
    </DetailView>
  }
  const none = <div className="pg-empty"><b>No attendance recorded</b>Choose another month or change the filters.</div>
  return <section className="workspace-panel">
    <PageHead title="Attendance reports" text={monthName(month) + ' · from the registers teachers submit by QR attendance.'}><FilterPanel schoolId={schoolId} fields={fields} documents={[
      { id: 'registers', label: 'Registers', build: s => tableDoc({ title: 'Attendance registers', ...base, fileName: 'Attendance registers ' + month, filters: note(s), head: ['Date', 'Standard', 'Section', 'Session', 'Teacher', 'Present', 'Absent', 'Total'], rows: pickS(s === 'all').map(x => { const l = marksOf.get(x.id) || [], p = l.filter(present).length; return [day(x.attendance_date), x.standard_name, x.section_name, sessionLabel(x.session_code), nameOf(x.teacher_person_id), p, l.length - p, l.length] }) }) },
      { id: 'students', label: 'Student attendance', build: s => tableDoc({ title: 'Student attendance', ...base, fileName: 'Student attendance ' + month, filters: note(s), head: ['Class', 'Roll no.', 'Admission no.', 'Student', 'Sessions', 'Present', 'Absent', 'Attendance'], rows: studentRows(pickS(s === 'all')).map(p => [p.cls, p.roll, p.id, p.name, p.all, p.present, p.all - p.present, percent(p.present, p.all)]) }) },
      { id: 'teachers', label: 'Teacher attendance', build: s => tableDoc({ title: 'Teacher attendance', ...base, fileName: 'Teacher attendance ' + month, filters: note(s), head: ['Date', 'Session', 'Teacher', 'Class', 'Checked in', 'Status'], rows: pickT(s === 'all').map(c => [day(c.attendance_date), sessionLabel(c.session_code), nameOf(c.teacher_person_id), c.checked_in_for_standard + ' ' + c.checked_in_for_section, new Date(c.checked_in_at).toLocaleTimeString('en-IN', { timeStyle: 'short' }), c.attendance_status]) }) },
    ]}/></PageHead>
    <div className="pg-stats"><div><b>{visible.length}</b><span>Registers</span></div><div><b>{percent(here, total)}</b><span>Attendance</span></div><div><b>{total - here}</b><span>Absent marks</span></div><div><b>{new Set(teachersIn.map(c => c.teacher_person_id)).size}</b><span>Teachers checked in</span></div></div>
    <div className="pg-tabs" role="tablist">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {loading ? <div className="pg-empty">Loading attendance…</div>
      : tab === 'Registers' ? visible.length ? <div className="pg-table"><table><thead><tr><th>Date</th><th>Class</th><th>Session</th><th>Taken by</th><th className="num">Present</th><th className="num">Absent</th><th/></tr></thead><tbody>{visible.map(s => { const l = marksOf.get(s.id) || [], p = l.filter(present).length; return <tr key={s.id}><td>{day(s.attendance_date)}</td><td><b>{s.standard_name} {s.section_name}</b></td><td>{sessionLabel(s.session_code)}</td><td>{nameOf(s.teacher_person_id)}</td><td className="num">{p}</td><td className="num">{l.length - p}</td><td className="num"><button type="button" className="pg-view" onClick={() => setOpenId(s.id)}>View</button></td></tr> })}</tbody></table></div> : none
        : tab === 'Students' ? pupils.length ? <div className="pg-table"><table><thead><tr><th>Student</th><th>Class</th><th className="num">Sessions</th><th className="num">Present</th><th className="num">Absent</th><th className="num">Attendance</th></tr></thead><tbody>{pupils.map(p => <tr key={p.id + p.cls}><td><b>{p.name}</b><small>{p.id}{p.roll && ' · Roll ' + p.roll}</small></td><td>{p.cls}</td><td className="num">{p.all}</td><td className="num">{p.present}</td><td className="num">{p.all - p.present}</td><td className="num"><Badge tone={p.present / p.all >= .75 ? 'green' : 'red'}>{percent(p.present, p.all)}</Badge></td></tr>)}</tbody></table></div> : none
          : tab === 'Teachers' ? teachersIn.length ? <div className="pg-table"><table><thead><tr><th>Date</th><th>Teacher</th><th>Session</th><th>Class</th><th>Checked in</th></tr></thead><tbody>{teachersIn.map(c => <tr key={c.id}><td>{day(c.attendance_date)}</td><td><b>{nameOf(c.teacher_person_id)}</b></td><td>{sessionLabel(c.session_code)}</td><td>{c.checked_in_for_standard} {c.checked_in_for_section}</td><td>{new Date(c.checked_in_at).toLocaleTimeString('en-IN', { timeStyle: 'short' })}</td></tr>)}</tbody></table></div> : none
            : <>
              {userRole !== 'Teacher' && <div className="pg-actions" style={{ margin: '0 0 14px' }}><button type="button" className="primary-action" disabled={busy || !standard || !section || submissions.some(s => s.standard_name === standard && s.section_name === section && s.status !== 'returned')} onClick={() => void submit()}>Submit {standard && section ? standard + ' ' + section + ' for ' + monthName(month) : 'monthly report'}</button>{!(standard && section) && <span>Choose one standard and one section in the filter.</span>}</div>}
              {submissions.length ? <div className="pg-table"><table><thead><tr><th>Class</th><th className="num">Records</th><th>Submitted</th><th>Status</th><th/></tr></thead><tbody>{submissions.filter(s => (!standard || s.standard_name === standard) && (!section || s.section_name === section)).map(s => <tr key={s.id}><td><b>{s.standard_name} {s.section_name}</b></td><td className="num">{s.record_count}</td><td>{new Date(s.submitted_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</td><td><Badge tone={s.status === 'approved' ? 'green' : s.status === 'returned' ? 'red' : 'amber'}>{s.status === 'approved' ? 'Approved' : s.status === 'returned' ? 'Returned' : 'Waiting for review'}</Badge>{s.review_note && <small>{s.review_note}</small>}</td>
                <td className="num">{s.status === 'submitted' && userRole !== 'Teacher' && (returning?.id === s.id ? <span className="pg-row" style={{ justifyContent: 'flex-end' }}><input className="pg-input" style={{ width: 220 }} aria-label="Reason" placeholder="Reason for returning it" maxLength={300} value={returning.note} onChange={e => setReturning({ id: s.id, note: e.target.value })}/><button type="button" className="pg-view" disabled={busy || !returning.note.trim()} onClick={() => void review(s.id, 'returned', returning.note)}>Return</button><button type="button" className="pg-view" onClick={() => setReturning(null)}>Cancel</button></span> : <span className="pg-row" style={{ justifyContent: 'flex-end' }}><button type="button" className="pg-view" disabled={busy} onClick={() => void review(s.id, 'approved', '')}>Approve</button><button type="button" className="pg-view" onClick={() => setReturning({ id: s.id, note: '' })}>Return</button></span>)}</td></tr>)}</tbody></table></div> : <div className="pg-empty"><b>No report submitted for {monthName(month)}</b></div>}
            </>}
  </section>
}
