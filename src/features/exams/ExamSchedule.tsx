import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Pencil, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField, type PanelDocument } from '../common/FilterPanel'
import { cellLines, classTimetables, wholeSchedule } from './documents'
import ExamEditor from './ExamEditor'
import './exams.css'
import { byStandard, day, loadExams, loadPapers, natural, weekday, type Exam, type Paper, type Problem, type Standard } from './shared'

export default function ExamSchedule({ schoolId, academicYear, standards, notify, openSeating }: { schoolId: string; academicYear: string; standards: Standard[]; notify: (message: string) => void; openSeating?: () => void }) {
  const [exams, setExams] = useState<Exam[]>([]), [papers, setPapers] = useState<Paper[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [openId, setOpenId] = useState(''), [editing, setEditing] = useState<Exam | 'new' | null>(null), [problems, setProblems] = useState<Problem[] | null>(null), [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<'' | 'publish' | 'reopen' | 'delete'>(''), [reason, setReason] = useState('')
  const [year, setYear] = useState(academicYear), [standard, setStandard] = useState(''), [section, setSection] = useState(''), [subject, setSubject] = useState(''), [date, setDate] = useState('')
  const load = useCallback(async () => {
    try { const [e, p] = await Promise.all([loadExams(schoolId), loadPapers(schoolId)]); setExams(e); setPapers(p); setError('') } catch (e) { setError((e as Error).message) }
    setLoading(false)
  }, [schoolId])
  useEffect(() => { void load() }, [load])
  const open = exams.find(e => e.id === openId), draftId = open?.status === 'draft' ? open.id : ''
  const check = useCallback(async (id: string) => { const { data, error: failed } = await supabase.rpc('check_school_exam', { p_school_id: schoolId, p_exam_id: id }); if (failed) setError(failed.message); else setProblems((data || []) as Problem[]) }, [schoolId])
  useEffect(() => { setProblems(null); setAsking(''); setReason(''); if (draftId && !editing) void check(draftId) }, [draftId, editing, check])

  const inYear = exams.filter(e => e.academic_year === year), pool = papers.filter(p => open ? p.exam_id === open.id : inYear.some(e => e.id === p.exam_id))
  const values = (pick: (p: Paper) => string, from = pool) => [...new Set(from.map(pick))].filter(Boolean)
  const clear = () => { setStandard(''); setSection(''); setSubject(''); setDate('') }
  const show = (id: string) => { setOpenId(id); clear(); setError('') }
  const fields: FilterField[] = [
    { key: 'year', label: 'Academic year', value: year, onChange: v => { setYear(v); show('') }, required: true, options: [...new Set([academicYear, ...exams.map(e => e.academic_year)])].sort().reverse() },
    { key: 'exam', label: 'Examination', value: openId, onChange: show, required: !!open, options: [{ value: '', label: 'All' }, ...inYear.map(e => ({ value: e.id, label: e.exam_name }))] },
    { key: 'standard', label: 'Standard', value: standard, onChange: v => { setStandard(v); setSection('') }, options: [{ value: '', label: 'All' }, ...values(p => p.standard_name).sort(byStandard)] },
    { key: 'section', label: 'Section', value: section, onChange: setSection, options: [{ value: '', label: 'All' }, ...values(p => p.section_name, pool.filter(p => !standard || p.standard_name === standard)).sort(natural)] },
    { key: 'subject', label: 'Subject', value: subject, onChange: setSubject, options: [{ value: '', label: 'All' }, ...values(p => p.subject_name).sort(natural)] },
    { key: 'date', label: 'Date', value: date, onChange: setDate, options: [{ value: '', label: 'All' }, ...values(p => p.exam_date).sort().map(d => ({ value: d, label: day(d) }))] },
  ]
  const matches = (p: Paper) => (!standard || p.standard_name === standard) && (!section || p.section_name === section) && (!subject || p.subject_name === subject) && (!date || p.exam_date === date)
  const filtered = pool.filter(matches), said = describeFilters(fields.slice(2))

  const act = async (run: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, done: (data: unknown) => void) => {
    setBusy(true); setError(''); const { data, error: failed } = await run(); setBusy(false)
    if (failed) { setError(failed.message); return }
    setAsking(''); setReason(''); await load(); done(data)
  }
  if (editing) return <ExamEditor schoolId={schoolId} academicYear={year} standards={standards} exam={editing === 'new' ? null : editing} papers={editing === 'new' ? [] : papers.filter(p => p.exam_id === editing.id)} onClose={() => setEditing(null)}
    onSaved={async (id, found) => { await load(); setEditing(null); setOpenId(id); clear(); notify(found ? 'Schedule saved. ' + found + (found === 1 ? ' conflict needs' : ' conflicts need') + ' your attention.' : 'Schedule saved as a draft.') }}/>

  if (open) {
    const docs: PanelDocument[] = [
      { id: 'classes', label: 'Timetable for each class', build: s => classTimetables(open, s === 'all' ? pool : filtered, s === 'all' ? '' : said) },
      { id: 'whole', label: 'Whole schedule', build: s => wholeSchedule(open, s === 'all' ? pool : filtered, s === 'all' ? '' : said) },
    ]
    const columns = [...new Set(filtered.map(p => p.standard_name))].sort(byStandard), dates = [...new Set(filtered.map(p => p.exam_date))].sort(), marked = pool.filter(p => p.is_published).length
    const bad = new Set((problems || []).flatMap(p => [p.paper, p.other]).filter(Boolean))
    return <DetailView title={open.exam_name} subtitle={open.exam_type + ' · ' + open.academic_year} back="Exam schedule" onBack={() => show('')} badge={<Badge tone={open.status === 'published' ? 'green' : 'amber'}>{open.status === 'published' ? 'Published' : 'Draft'}</Badge>}
      actions={<>{open.status === 'draft' ? <><button type="button" className="secondary-action" onClick={() => setEditing(open)}><Pencil size={15}/> Edit</button><button type="button" className="secondary-action" onClick={() => setAsking('delete')}>Delete</button><button type="button" className="primary-action" disabled={busy || !problems || problems.length > 0} onClick={() => setAsking('publish')}>Publish</button></>
        : <><button type="button" className="secondary-action" onClick={() => setAsking('reopen')}>Reopen to edit</button>{openSeating && <button type="button" className="secondary-action" onClick={openSeating}>Seat allotment</button>}</>}<FilterPanel schoolId={schoolId} fields={fields} documents={docs}/></>}>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      {asking === 'publish' && <div className="pg-note is-warn">Publish this schedule? Seat allotment and mark entry open for it, and the timetable SMS goes out if you switched it on.<div className="pg-actions"><button type="button" className="primary-action" disabled={busy} onClick={() => void act(() => supabase.rpc('publish_school_exam', { p_school_id: schoolId, p_exam_id: open.id }), d => { const r = d as { published: boolean; problems: Problem[] }; if (r.published) notify(open.exam_name + ' is published.'); else setProblems(r.problems) })}>Yes, publish</button><button type="button" className="secondary-action" onClick={() => setAsking('')}>Not yet</button></div></div>}
      {asking === 'delete' && <div className="pg-note is-warn">Delete the draft of {open.exam_name} with its {pool.length} papers? This cannot be undone.<div className="pg-actions"><button type="button" className="secondary-action" disabled={busy} onClick={() => void act(() => supabase.rpc('delete_school_exam', { p_school_id: schoolId, p_exam_id: open.id }), () => { show(''); notify('Draft deleted.') })}>Yes, delete it</button><button type="button" className="secondary-action" onClick={() => setAsking('')}>Keep it</button></div></div>}
      {asking === 'reopen' && <div className="pg-note is-warn"><label className="pg-field">Why are you changing a published schedule?<input className="pg-input" value={reason} maxLength={300} onChange={e => setReason(e.target.value)}/></label><div className="pg-actions"><button type="button" className="primary-action" disabled={busy || reason.trim().length < 5} onClick={() => void act(() => supabase.rpc('reopen_school_exam', { p_school_id: schoolId, p_exam_id: open.id, p_reason: reason }), () => notify('The schedule is a draft again. Publish it when you are done.'))}>Reopen</button><button type="button" className="secondary-action" onClick={() => setAsking('')}>Cancel</button></div></div>}
      <Facts items={[['Dates', day(open.start_date) + ' to ' + day(open.end_date)], ['Standards', [...new Set(pool.map(p => p.standard_name))].sort(byStandard).join(', ') || '—'], ['Papers', pool.length], open.status === 'published' ? ['Marks submitted', marked + ' of ' + pool.length] : ['Last reopened because', open.reopen_reason || '—']]}/>
      {open.status === 'draft' && problems && (problems.length ? <div className="pg-note is-error" role="alert"><b><AlertTriangle size={14}/> {problems.length === 1 ? 'One conflict stops' : problems.length + ' conflicts stop'} publishing</b><ul>{problems.slice(0, 30).map((p, i) => <li key={i}>{p.message}</li>)}{problems.length > 30 && <li>and {problems.length - 30} more</li>}</ul></div> : <p className="pg-note"><CheckCircle2 size={14}/> No conflicts. This schedule can be published.</p>)}
      {open.instructions && <><h3 className="pg-section">Instructions</h3><div className="an-body">{open.instructions}</div></>}
      <h3 className="pg-section">Timetable{said && <small className="ex-said"> {said}</small>}</h3>
      {filtered.length ? <div className="pg-table ex-grid"><table><thead><tr><th>Date</th>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead><tbody>{dates.map(d => <tr key={d}><th scope="row"><b>{day(d)}</b><small>{weekday(d)}</small></th>{columns.map(c => <td key={c}>{cellLines(filtered.filter(p => p.exam_date === d && p.standard_name === c), pool.filter(p => p.standard_name === c)).map(l => <div key={l.key} className={'ex-paper' + (bad.has(l.key) ? ' is-bad' : '')}><b>{l.subject}</b><small>{l.time}{l.sections && ' · ' + l.sections}</small></div>)}</td>)}</tr>)}</tbody></table></div> : <div className="pg-empty"><b>{pool.length ? 'No paper matches these filters' : 'No papers yet'}</b></div>}
    </DetailView>
  }
  const list = inYear.filter(e => !(standard || section || subject || date) || papers.some(p => p.exam_id === e.id && matches(p)))
  const summary: PanelDocument[] = [{ id: 'papers', label: 'All exam papers', build: s => {
    const rows = (s === 'all' ? pool : filtered); if (!rows.length) return 'There are no papers for this selection.'
    return { title: 'Examination papers', academicYear: year, filters: s === 'all' ? '' : said, fileName: 'Exam papers ' + year, sections: [{ name: 'Papers', blocks: [{ kind: 'table', head: ['Examination', 'Date', 'Standard', 'Section', 'Subject', 'Time', 'Max. marks', 'Status'], rows: rows.map(p => [p.exam_name, day(p.exam_date), p.standard_name, p.section_name, p.subject_name, cellLines([p], [p])[0].time, p.max_marks, inYear.find(e => e.id === p.exam_id)?.status === 'published' ? 'Published' : 'Draft']) }] }] }
  } }]
  return <section className="workspace-panel">
    <PageHead title="Exam schedule" text={'Examinations of ' + year + '. Publish a schedule to open its seat allotment and mark entry.'}><button type="button" className="primary-action" onClick={() => setEditing('new')}><Plus size={15}/> New examination</button><FilterPanel schoolId={schoolId} fields={fields} documents={summary}/></PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {loading ? <div className="pg-empty">Loading examinations…</div> : list.length ? <div className="pg-table"><table><thead><tr><th>Examination</th><th>Dates</th><th>Standards</th><th className="num">Papers</th><th>Status</th><th/></tr></thead><tbody>{list.map(e => { const mine = papers.filter(p => p.exam_id === e.id); return <tr key={e.id}><td><b>{e.exam_name}</b><small>{e.exam_type}</small></td><td>{day(e.start_date)} to {day(e.end_date)}</td><td>{[...new Set(mine.map(p => p.standard_name))].sort(byStandard).join(', ') || '—'}</td><td className="num">{mine.length}</td><td><Badge tone={e.status === 'published' ? 'green' : 'amber'}>{e.status === 'published' ? 'Published' : 'Draft'}</Badge></td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + e.exam_name} onClick={() => { const keep = { standard, section, subject, date }; show(e.id); setStandard(keep.standard); setSection(keep.section); setSubject(keep.subject); setDate(keep.date) }}>View</button></td></tr> })}</tbody></table></div>
      : <div className="pg-empty"><b>{inYear.length ? 'No examination matches these filters' : 'No examinations in ' + year}</b>{!inYear.length && 'Create the first one with New examination.'}</div>}
  </section>
}
