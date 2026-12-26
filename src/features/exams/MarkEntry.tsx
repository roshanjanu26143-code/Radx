import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { FileUp } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { readSheet } from '../../utils/readSheet'
import { Badge, PageHead } from '../common/DetailView'
import FilterPanel, { type PanelDocument } from '../common/FilterPanel'
import type { Person } from '../peoples/types'
import { byStandard, className, day, loadExams, loadMarks, loadPapers, natural, type Exam, type Paper } from './shared'
import './exams.css'

type Row = { value: string; absent: boolean; remarks: string }
const EMPTY: Row = { value: '', absent: false, remarks: '' }
/** Entries that are not saved yet, kept while the app is open so that a look at another page does not lose them. */
const unsaved = new Map<string, Record<string, Row>>()
const same = (a?: Row, b?: Row) => (a?.value.trim() || '') === (b?.value.trim() || '') && !!a?.absent === !!b?.absent && (a?.remarks.trim() || '') === (b?.remarks.trim() || '')
const problemOf = (r: Row | undefined, max: number) => { const v = r?.value.trim() || ''; if (!r || r.absent || !v) return ''; if (!/^\d+(\.\d{1,2})?$/.test(v)) return 'Numbers only, with at most two decimals'; return Number(v) > max ? 'The maximum is ' + max : '' }

/** Entering marks, and nothing else. Results are shown on the Student Performance page. */
export default function MarkEntry({ schoolId, academicYear, closedYears, records, canCorrect, notify }: { schoolId: string; academicYear: string; closedYears?: string[]; records: Person[]; canCorrect: boolean; notify: (message: string) => void }) {
  const [exams, setExams] = useState<Exam[]>([]), [papers, setPapers] = useState<Paper[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [pick, setPick] = useState({ year: academicYear, exam: '', standard: '', section: '', subject: '' }), [wanted, setWanted] = useState<typeof pick | null>(null)
  const [saved, setSaved] = useState<Record<string, Row>>({}), [rows, setRows] = useState<Record<string, Row>>({}), [ready, setReady] = useState(''), [ask, setAsk] = useState<'' | 'submit' | 'correct'>(''), [reason, setReason] = useState(''), [note, setNote] = useState('')
  const table = useRef<HTMLDivElement>(null)
  const load = useCallback(async () => { try { const [e, p] = await Promise.all([loadExams(schoolId), loadPapers(schoolId)]); setExams(e.filter(x => x.status === 'published')); setPapers(p); setError('') } catch (e) { setError((e as Error).message) } setLoading(false) }, [schoolId])
  useEffect(() => { void load() }, [load])

  const inYear = exams.filter(e => e.academic_year === pick.year), examPapers = papers.filter(p => p.exam_id === pick.exam), standards = [...new Set(examPapers.map(p => p.standard_name))].sort(byStandard)
  const sections = [...new Set(examPapers.filter(p => p.standard_name === pick.standard).map(p => p.section_name))].sort(natural), subjects = examPapers.filter(p => p.standard_name === pick.standard && p.section_name === pick.section).map(p => p.subject_name).sort(natural)
  const paper = examPapers.find(p => p.standard_name === pick.standard && p.section_name === pick.section && p.subject_name === pick.subject), exam = exams.find(e => e.id === pick.exam)
  // students of a finished year are in other classes now, so its papers list the students who have a mark
  const past = !!paper && !!closedYears?.includes(paper.academic_year)
  const students = useMemo(() => !paper ? [] : past ? records.filter(p => saved[p.id]).sort((a, b) => a.name.localeCompare(b.name)) : records.filter(p => p.type === 'Student' && p.details.joining_standard === paper.standard_name && (!paper.section_name || (p.details.section || '') === paper.section_name)).sort((a, b) => natural(a.details.roll_number || '~', b.details.roll_number || '~') || a.name.localeCompare(b.name)), [records, paper, past, past && saved])
  const paperId = paper?.id || ''
  const loadRows = useCallback(async (id: string) => {
    try { const map = Object.fromEntries((await loadMarks(schoolId, [id])).map(m => [m.student_person_id, { value: m.marks_obtained === null ? '' : String(m.marks_obtained), absent: m.is_absent, remarks: m.remarks || '' }])); const kept = unsaved.get(id); setSaved(map); setRows(kept ? { ...map, ...kept } : map); setReady(id); if (kept) setNote('Your unsaved entries are still here. Save them when you are ready.') } catch (e) { setError((e as Error).message) }
  }, [schoolId])
  useEffect(() => { setReady(''); setSaved({}); setRows({}); setAsk(''); setReason(''); setNote(''); setError(''); if (paperId) void loadRows(paperId) }, [paperId, loadRows])

  const changed = students.filter(s => !same(rows[s.id], saved[s.id])), wrong = paper ? students.filter(s => problemOf(rows[s.id], paper.max_marks)) : [], done = students.filter(s => rows[s.id]?.absent || rows[s.id]?.value.trim()).length, absent = students.filter(s => rows[s.id]?.absent).length
  useEffect(() => { if (!changed.length) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop) }, [changed.length])
  useEffect(() => { if (ready !== paperId || !ready) return; if (changed.length && !paper?.is_published) unsaved.set(ready, Object.fromEntries(changed.map(c => [c.id, rows[c.id]]))); else unsaved.delete(ready) }) // follows every edit
  /** Choosing something clears what depends on it, and fills in a choice when there is only one. */
  const go = (next: typeof pick) => {
    const of = papers.filter(p => p.exam_id === next.exam), one = (l: string[]) => { const u = [...new Set(l)]; return u.length === 1 ? u[0] : null }
    if (next.exam && !next.standard) next.standard = one(of.map(p => p.standard_name)) ?? ''
    const cls = of.filter(p => p.standard_name === next.standard); if (next.standard && !cls.some(p => p.section_name === next.section && next.section)) next.section = one(cls.map(p => p.section_name)) ?? ''
    if (changed.length && !wanted) { setWanted(next); return }
    setWanted(null); setPick(next)
  }
  const set = (id: string, v: Partial<Row>) => setRows(r => ({ ...r, [id]: { ...(r[id] || EMPTY), ...v } }))
  /** The first letter of AB or Absent already marks the student absent, so the letters after it change nothing. */
  const type = (id: string, value: string) => /^(a|ab|abs|absent)$/i.test(value.trim()) || (rows[id]?.absent && /^[a-z]$/i.test(value.trim())) ? set(id, { value: '', absent: true }) : set(id, { value, absent: false })
  const locked = !!paper?.is_published || past || busy, correcting = !!paper && !paper.is_published && !!paper.marks_submitted_at

  const save = async (submit: boolean) => {
    if (!paper || wrong.length) return
    setBusy(true); setError('')
    // Only what changed is sent, so two people can enter marks for one class without undoing each other.
    const { data, error: failed } = await supabase.rpc('save_exam_marks', { p_school_id: schoolId, p_exam_schedule_id: paper.id, p_submit: submit, p_marks: changed.map(s => { const r = rows[s.id]; return { student_person_id: s.id, marks_obtained: r.absent || !r.value.trim() ? null : Number(r.value), is_absent: r.absent, remarks: r.remarks.trim() || null } }) })
    setBusy(false); setAsk('')
    if (failed) { setError(failed.message); return }
    const r = data as { saved: number; missing: number }
    unsaved.delete(paper.id); setNote(''); await loadRows(paper.id); if (submit) await load()
    notify(submit ? 'Marks submitted.' : 'Draft saved. ' + (r.missing ? r.missing + ' of ' + students.length + ' still to enter.' : 'All ' + students.length + ' students have an entry.'))
  }
  const correct = async () => {
    if (!paper) return
    setBusy(true); const { error: failed } = await supabase.rpc('reopen_exam_marks', { p_school_id: schoolId, p_exam_schedule_id: paper.id, p_reason: reason }); setBusy(false)
    if (failed) { setError(failed.message); return }
    setAsk(''); setReason(''); await load(); notify('Correction opened. Every change is recorded. Submit again when you are done.')
  }
  const importFile = async (file: File) => {
    if (!paper) return
    setNote(''); setError('')
    try {
      const sheet = await readSheet(file), at = sheet.findIndex(r => r.some(c => /^admission (no\.?|number)$/i.test(c.trim())) && r.some(c => /^marks/i.test(c.trim())))
      if (at < 0) throw new Error('The file needs the columns "Admission no." and "Marks". Download the mark sheet as Excel and fill that in.')
      const top = sheet.slice(0, at).flat().map(c => c.trim()); for (const [i, v] of [['Examination', paper.exam_name], ['Subject', paper.subject_name], ['Class', className(paper.standard_name, paper.section_name)]] as const) { const k = top.indexOf(i); if (k >= 0 && top.slice(k + 1).find(Boolean) !== v) throw new Error('This sheet is for ' + i.toLowerCase() + ' ' + top.slice(k + 1).find(Boolean) + ', not ' + v + '.') }
      const head = sheet[at].map(c => c.trim()), idAt = head.findIndex(c => /^admission/i.test(c)), markAt = head.findIndex(c => /^marks/i.test(c)), noteAt = head.findIndex(c => /^remark/i.test(c)), known = new Map(students.map(s => [s.id.toLowerCase(), s.id])), next: Record<string, Row> = {}, unknown: string[] = []
      for (const r of sheet.slice(at + 1)) { const id = (r[idAt] || '').trim(), v = (r[markAt] || '').trim(); if (!id || !v) continue; const s = known.get(id.toLowerCase()); if (!s) { unknown.push(id); continue } if (next[s]) throw new Error(id + ' is listed twice.'); const ab = /^(a|ab|abs|absent)$/i.test(v); next[s] = { value: ab ? '' : v, absent: ab, remarks: noteAt >= 0 ? (r[noteAt] || '').trim() : rows[s]?.remarks || '' } }
      if (!Object.keys(next).length) throw new Error('No marks for this class were found in the file.')
      setRows(r => ({ ...r, ...next })); setNote(Object.keys(next).length + ' marks filled in from ' + file.name + '. Check them, then save.' + (unknown.length ? ' Not in this class: ' + unknown.slice(0, 5).join(', ') + (unknown.length > 5 ? ' and ' + (unknown.length - 5) + ' more' : '') + '.' : ''))
    } catch (e) { setError((e as Error).message) }
  }
  const step = (e: KeyboardEvent<HTMLInputElement>, i: number) => { const to = e.key === 'Enter' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : -1; if (to < 0) return; e.preventDefault(); const el = table.current?.querySelectorAll<HTMLInputElement>('input[data-mark]')[to]; el?.focus(); el?.select() }
  const paste = (e: ClipboardEvent<HTMLInputElement>, i: number) => { const list = e.clipboardData.getData('text').replace(/\r?\n$/, '').split(/\r?\n/); if (list.length < 2) return; e.preventDefault(); list.forEach((v, k) => { const s = students[i + k]; if (s) type(s.id, v.split('\t')[0].trim()) }) }

  const documents: PanelDocument[] = paper ? [{ id: 'sheet', label: 'Mark sheet', scopes: ['all'], build: () => ({ title: 'Mark sheet', academicYear: paper.academic_year, filters: paper.is_published ? 'Submitted' : 'Draft, not submitted', fileName: 'Marks ' + className(paper.standard_name, paper.section_name) + ' ' + paper.subject_name, orientation: 'portrait', sections: [{ name: paper.subject_name, blocks: [{ kind: 'facts', items: [['Examination', paper.exam_name], ['Class', className(paper.standard_name, paper.section_name)], ['Subject', paper.subject_name], ['Exam date', day(paper.exam_date)], ['Maximum marks', paper.max_marks], ['Pass marks', paper.pass_marks]] }, { kind: 'table', head: ['Roll no.', 'Admission no.', 'Student', 'Marks', 'Remarks'], widths: [12, 18, 34, 12, 24], rows: students.map(s => { const r = saved[s.id]; return [s.details.roll_number, s.id, s.name, r?.absent ? 'AB' : r?.value ? Number(r.value) : '', r?.remarks] }) }, { kind: 'signatures', items: [{ role: 'Subject teacher' }, { role: 'Exam in charge' }] }] }] }) }] : []
  const select = (label: string, value: string, options: [string, string][], change: (v: string) => void, empty = 'Choose') => <label>{label}<select value={value} disabled={busy} onChange={e => change(e.target.value)}>{empty && <option value="">{empty}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  return <section className="workspace-panel">
    <PageHead title="Mark entry" text="Choose the paper, enter the marks, save drafts, and submit when every student has an entry.">{paper && !paper.is_published && <label className="secondary-action me-file"><FileUp size={15}/> Fill from Excel<input type="file" className="sr-only" accept=".xlsx,.csv" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f) }}/></label>}{documents.length > 0 && <FilterPanel schoolId={schoolId} documents={documents}/>}</PageHead>
    <div className="pg-form me-pick">
      {select('Academic year', pick.year, [...new Set([academicYear, ...exams.map(e => e.academic_year)])].sort().reverse().map(y => [y, y]), v => go({ year: v, exam: '', standard: '', section: '', subject: '' }), '')}
      {select('Examination', pick.exam, inYear.map(e => [e.id, e.exam_name]), v => go({ ...pick, exam: v, standard: '', section: '', subject: '' }))}
      {select('Standard', pick.standard, standards.map(s => [s, s]), v => go({ ...pick, standard: v, section: '', subject: '' }))}
      {!(sections.length === 1 && !sections[0]) && select('Section', pick.section, sections.map(s => [s, s]), v => go({ ...pick, section: v, subject: papers.some(p => p.exam_id === pick.exam && p.standard_name === pick.standard && p.section_name === v && p.subject_name === pick.subject) ? pick.subject : '' }))}
      {select('Subject', pick.subject, subjects.map(s => [s, s]), v => go({ ...pick, subject: v }))}
    </div>
    {wanted && <div className="pg-note is-warn" role="alert">You have {changed.length} unsaved {changed.length === 1 ? 'entry' : 'entries'}. Leave without saving?<div className="pg-actions"><button type="button" className="secondary-action" onClick={() => { const w = wanted; unsaved.delete(paperId); setWanted(null); setPick(w) }}>Leave without saving</button><button type="button" className="secondary-action" onClick={() => setWanted(null)}>Stay here</button></div></div>}
    {error && <p className="pg-note is-error" role="alert">{error}</p>}{note && <p className="pg-note" role="status">{note}</p>}
    {loading ? <div className="pg-empty">Loading examinations…</div> : !inYear.length ? <div className="pg-empty"><b>No published examination in {pick.year}</b>Marks can be entered once an exam schedule is published.</div> : !paper ? <div className="pg-empty"><b>Choose an examination, class and subject</b></div>
      : ready !== paper.id ? <div className="pg-empty">Loading students…</div> : !students.length ? <div className="pg-empty"><b>No students in {className(paper.standard_name, paper.section_name)}</b></div> : <>
        <div className="me-bar"><span><b>{exam?.exam_name} · {paper.subject_name}</b> Maximum {paper.max_marks}, pass {paper.pass_marks}</span><Badge tone={paper.is_published ? 'green' : 'amber'}>{paper.is_published ? 'Submitted' : correcting ? 'Correction open' : 'Draft'}</Badge><span className="me-count">{done} of {students.length} entered{absent > 0 && ', ' + absent + ' absent'}{wrong.length > 0 && <b className="me-bad"> {wrong.length} not valid</b>}</span></div>
        <div className="pg-table me-table" ref={table}><table><thead><tr><th>Roll no.</th><th>Student</th><th>Marks</th><th>Absent</th><th>Remarks</th></tr></thead><tbody>{students.map((s, i) => { const r = rows[s.id], bad = problemOf(r, paper.max_marks); return <tr key={s.id} className={same(r, saved[s.id]) ? '' : 'is-new'}>
          <td>{s.details.roll_number || '—'}</td><td><b>{s.name}</b><small>{s.id}</small></td>
          <td><input data-mark inputMode="decimal" autoComplete="off" aria-label={'Marks of ' + s.name} aria-invalid={!!bad} disabled={locked} placeholder={r?.absent ? 'AB' : ''} value={r?.value || ''} onChange={e => type(s.id, e.target.value)} onKeyDown={e => step(e, i)} onPaste={e => paste(e, i)}/>{bad && <small className="me-bad">{bad}</small>}</td>
          <td><input type="checkbox" aria-label={s.name + ' absent'} disabled={locked} checked={!!r?.absent} onChange={e => set(s.id, e.target.checked ? { absent: true, value: '' } : { absent: false })}/></td>
          <td><input aria-label={'Remarks for ' + s.name} disabled={locked} maxLength={300} value={r?.remarks || ''} onChange={e => set(s.id, { remarks: e.target.value })}/></td></tr> })}</tbody></table></div>
        {ask === 'submit' && <div className="pg-note is-warn">Submit the marks of {students.length} students? They are locked after that, and changes need a correction with a reason.<div className="pg-actions"><button type="button" className="primary-action" disabled={busy} onClick={() => void save(true)}>Yes, submit</button><button type="button" className="secondary-action" onClick={() => setAsk('')}>Not yet</button></div></div>}
        {ask === 'correct' && <div className="pg-note is-warn"><label className="pg-field">Why do these marks need a correction?<input className="pg-input" maxLength={300} value={reason} onChange={e => setReason(e.target.value)}/></label><div className="pg-actions"><button type="button" className="primary-action" disabled={busy || reason.trim().length < 5} onClick={() => void correct()}>Open the correction</button><button type="button" className="secondary-action" onClick={() => setAsk('')}>Cancel</button></div></div>}
        <div className="pg-actions me-actions">{paper.is_published ? canCorrect ? <button type="button" className="secondary-action" onClick={() => setAsk('correct')}>Correct marks</button> : <span>These marks are submitted. Ask the school Admin to open a correction.</span>
          : <><button type="button" className="secondary-action" disabled={busy || !changed.length || wrong.length > 0} onClick={() => void save(false)}>{busy ? 'Saving…' : 'Save draft'}</button><button type="button" className="primary-action" disabled={busy || wrong.length > 0 || done < students.length} onClick={() => setAsk('submit')}>Submit marks</button>{done < students.length ? <span>Enter a mark or Absent for {students.length - done} more to submit.</span> : changed.length > 0 && <span>{changed.length} unsaved</span>}</>}</div>
      </>}
  </section>
}
