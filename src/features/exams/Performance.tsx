import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField, type PanelDocument } from '../common/FilterPanel'
import type { DocSection } from '../documents'
import { PersonPhoto } from '../peoples/photos'
import type { Person } from '../peoples/types'
import { Bars, Trend } from './Charts'
import { passed, ranked, results, subjectSummaries, type Result } from './results'
import { byStandard, className, day, loadExams, loadMarks, loadPapers, loadStudentMarks, natural, type Exam, type Mark, type Paper } from './shared'
import './exams.css'

const pct = (v: number) => Math.round(v * 10) / 10 + '%', shown = (m?: Mark) => !m ? '—' : m.is_absent ? 'AB' : String(m.marks_obtained)
const TONE = { Pass: 'green', Fail: 'red', Incomplete: 'amber' } as const
const PAGE = 50

/** Read only. Every figure is worked out from the marks saved in Mark Entry. */
export default function Performance({ schoolId, academicYear, records }: { schoolId: string; academicYear: string; records: Person[] }) {
  const [exams, setExams] = useState<Exam[]>([]), [papers, setPapers] = useState<Paper[]>([]), [marks, setMarks] = useState<Mark[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [year, setYear] = useState(academicYear), [examId, setExamId] = useState(''), [standard, setStandard] = useState(''), [section, setSection] = useState(''), [subject, setSubject] = useState(''), [search, setSearch] = useState(''), [source, setSource] = useState('submitted')
  const [openId, setOpenId] = useState(''), [own, setOwn] = useState<{ papers: Paper[]; marks: Mark[] } | null>(null), [page, setPage] = useState(0)
  useEffect(() => { void Promise.all([loadExams(schoolId), loadPapers(schoolId)]).then(([e, p]) => { setExams(e.filter(x => p.some(y => y.exam_id === x.id && (y.is_published || y.marks_submitted_at || x.status === 'published')))); setPapers(p); setLoading(false) }).catch(e => { setError(e.message); setLoading(false) }) }, [schoolId])
  const counts = useCallback((p: Paper) => source === 'all' || p.is_published, [source])
  const people = useMemo(() => new Map(records.map(p => [p.id, p])), [records]), nameOf = (id: string) => people.get(id)?.name || id, rollOf = (id: string) => people.get(id)?.details.roll_number || ''

  const years = [...new Set([academicYear, ...exams.map(e => e.academic_year)])].sort().reverse(), inYear = exams.filter(e => e.academic_year === year)
  // Starts on the newest examination that has marks to show.
  const exam = inYear.find(e => e.id === examId) || inYear.find(e => papers.some(p => p.exam_id === e.id && counts(p) && p.marks_submitted_at)) || inYear[0]
  const examPapers = papers.filter(p => p.exam_id === exam?.id), standards = [...new Set(examPapers.map(p => p.standard_name))].sort(byStandard)
  const std = standards.includes(standard) ? standard : standards.find(s => examPapers.some(p => p.standard_name === s && counts(p))) || standards[0] || ''
  const ofStandard = examPapers.filter(p => p.standard_name === std), sections = [...new Set(ofStandard.map(p => p.section_name))].filter(Boolean).sort(natural), sec = sections.includes(section) ? section : '', subjects = [...new Set(ofStandard.map(p => p.subject_name))].sort(natural), sub = subjects.includes(subject) ? subject : ''
  const key = ofStandard.filter(counts).map(p => p.id).join(',')
  useEffect(() => { let live = true; setMarks([]); if (key) loadMarks(schoolId, key.split(',')).then(m => { if (live) { setMarks(m); setError('') } }).catch(e => { if (live) setError(e.message) }); return () => { live = false } }, [schoolId, key])
  useEffect(() => { setPage(0) }, [key, sec, sub, search])

  const fields: FilterField[] = [
    { key: 'year', label: 'Academic year', value: year, onChange: v => { setYear(v); setExamId('') }, required: true, options: years },
    { key: 'exam', label: 'Examination', value: exam?.id || '', onChange: setExamId, required: true, options: inYear.map(e => ({ value: e.id, label: e.exam_name })) },
    { key: 'standard', label: 'Standard', value: std, onChange: v => { setStandard(v); setSection('') }, required: true, options: standards },
    { key: 'section', label: 'Section', value: sec, onChange: setSection, options: [{ value: '', label: 'All' }, ...sections] },
    { key: 'subject', label: 'Subject', value: sub, onChange: setSubject, options: [{ value: '', label: 'All' }, ...subjects] },
    { key: 'marks', label: 'Marks', value: source, onChange: setSource, options: [{ value: 'submitted', label: 'Submitted only' }, { value: 'all', label: 'Also saved drafts' }] },
    { key: 'student', label: 'Student', type: 'search', value: search, onChange: setSearch, placeholder: 'Name, admission or roll number' },
  ]
  const view = (all: boolean) => { const p = ofStandard.filter(x => counts(x) && (all || ((!sec || x.section_name === sec) && (!sub || x.subject_name === sub)))); const list = ranked(results(p, marks)), q = search.trim().toLowerCase(); return { papers: p, list, visible: all || !q ? list : list.filter(r => (nameOf(r.student) + ' ' + r.student + ' ' + rollOf(r.student)).toLowerCase().includes(q)) } }
  const now = view(false), group = className(std, sec), complete = now.list.filter(r => r.status !== 'Incomplete')
  const markOf = (r: Result, list: Paper[], s: string) => { const p = list.find(x => x.subject_name === s && x.section_name === r.section); return p ? r.marks.get(p.id) : undefined }
  const heads = (list: Paper[]) => [...new Set(list.filter(p => marks.some(m => m.exam_schedule_id === p.id)).map(p => p.subject_name))].sort(natural)

  // ---------- one student ----------
  useEffect(() => {
    setOwn(null); if (!openId) return
    let live = true
    void (async () => {
      const mine = await loadStudentMarks(schoolId, openId), ids = new Set(mine.map(m => m.exam_schedule_id)), sat = papers.filter(p => ids.has(p.id)), classes = new Set(sat.map(p => p.exam_id + '|' + p.standard_name + '|' + p.section_name))
      const all = papers.filter(p => counts(p) && classes.has(p.exam_id + '|' + p.standard_name + '|' + p.section_name))
      const m = await loadMarks(schoolId, all.map(p => p.id)); if (live) setOwn({ papers: all, marks: m })
    })().catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [openId, schoolId, papers, counts])
  if (openId) {
    const person = people.get(openId), history = own ? exams.flatMap(e => { const p = own.papers.filter(x => x.exam_id === e.id), ids = new Set(p.map(x => x.id)), list = ranked(results(p, own.marks.filter(m => ids.has(m.exam_schedule_id)))), r = list.find(x => x.student === openId); return r ? [{ exam: e, papers: p, r, of: list.length }] : [] }).sort((a, b) => a.exam.start_date.localeCompare(b.exam.start_date)) : []
    const allPapers = history.flatMap(h => h.papers), mine = history.flatMap(h => [...h.r.marks.values()]), last = history[history.length - 1], bySubject = subjectSummaries(allPapers, mine)
    const byYear = [...new Set(history.map(h => h.exam.academic_year))].sort().map(y => { const l = history.filter(h => h.exam.academic_year === y); return { label: y, value: l.reduce((t, h) => t + h.r.got, 0) / l.reduce((t, h) => t + h.r.max, 0) * 100, detail: l.length + (l.length === 1 ? ' examination' : ' examinations') } })
    const facts: [string, string | number][] = [['Admission no.', openId], ['Roll no.', rollOf(openId) || '—'], ['Class', person ? className(person.details.joining_standard || '', person.details.section || '') : '—']]
    const paperRows = (h: typeof history[number]) => h.papers.filter(p => h.r.marks.has(p.id)).sort((a, b) => natural(a.subject_name, b.subject_name)).map(p => { const m = h.r.marks.get(p.id)!; return { p, m, share: (m.marks_obtained ?? 0) / p.max_marks * 100, ok: passed(m, p) } })
    const report = (h: typeof history[number]): DocSection => ({ name: h.exam.exam_name, blocks: [
      { kind: 'facts', items: [['Student', nameOf(openId)], facts[0], ['Roll no.', rollOf(openId)], ['Class', className(h.r.standard, h.r.section)], ['Examination', h.exam.exam_name], ['Academic year', h.exam.academic_year]] },
      { kind: 'table', head: ['Subject', 'Maximum', 'Pass marks', 'Marks', 'Percentage', 'Result'], rows: [...paperRows(h).map(x => [x.p.subject_name, x.p.max_marks, x.p.pass_marks, shown(x.m), pct(x.share), x.m.is_absent ? 'Absent' : x.ok ? 'Pass' : 'Fail']), ['Total', h.r.max, '', h.r.got, pct(h.r.percent), h.r.status]], strong: [paperRows(h).length] },
      { kind: 'facts', items: [['Grade', h.r.grade], ['Rank in class', h.r.rank ? h.r.rank + ' of ' + h.of : 'Not ranked'], ['Result', h.r.status]] },
      { kind: 'signatures', items: [{ role: 'Class teacher' }, { role: 'Principal' }, { role: 'Parent or guardian' }] },
    ] })
    const docs: PanelDocument[] = !history.length ? [] : [
      { id: 'last', label: 'Report card, ' + last.exam.exam_name, scopes: ['all'], build: () => ({ title: 'Report card', academicYear: last.exam.academic_year, fileName: 'Report card ' + nameOf(openId) + ' ' + last.exam.exam_name, orientation: 'portrait', sections: [report(last)] }) },
      { id: 'cards', label: 'Report cards, all examinations', scopes: ['all'], build: () => ({ title: 'Report card', fileName: 'Report cards ' + nameOf(openId), orientation: 'portrait', sections: history.map(report) }) },
      { id: 'history', label: 'Academic history', scopes: ['all'], build: () => ({ title: 'Academic history', fileName: 'Academic history ' + nameOf(openId), orientation: 'portrait', sections: [{ name: 'History', blocks: [{ kind: 'facts', items: [['Student', nameOf(openId)], ...facts] }, { kind: 'table', title: 'Examinations', head: ['Year', 'Examination', 'Class', 'Total', 'Percentage', 'Grade', 'Rank', 'Result'], rows: history.map(h => [h.exam.academic_year, h.exam.exam_name, className(h.r.standard, h.r.section), h.r.got + ' / ' + h.r.max, pct(h.r.percent), h.r.grade, h.r.rank, h.r.status]) }, { kind: 'table', title: 'Subjects, average of all examinations', head: ['Subject', 'Papers', 'Average', 'Highest'], rows: bySubject.map(s => [s.subject, s.students, pct(s.average), pct(s.highest)]) }, { kind: 'table', title: 'Academic years', head: ['Year', 'Examinations', 'Percentage'], rows: byYear.map(y => [y.label, y.detail, pct(y.value)]) }] }] }) },
    ]
    return <DetailView title={nameOf(openId)} subtitle="Academic performance" back="Student performance" onBack={() => setOpenId('')} badge={last && <Badge tone={TONE[last.r.status]}>{last.r.status}</Badge>} actions={docs.length > 0 && <FilterPanel schoolId={schoolId} documents={docs}/>}>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      <div className="pf-who"><PersonPhoto name={nameOf(openId)} path={person?.photo || null}/><Facts items={facts}/></div>
      {!own ? <div className="pg-empty">Loading results…</div> : !history.length ? <div className="pg-empty"><b>No submitted results yet</b></div> : <>
        <div className="pg-stats"><div><b>{pct(last.r.percent)}</b><span>{last.exam.exam_name}</span></div><div><b>{last.r.grade}</b><span>Grade</span></div><div><b>{last.r.rank ? last.r.rank + ' of ' + last.of : '—'}</b><span>Rank in class</span></div><div><b>{last.r.got} / {last.r.max}</b><span>Total marks</span></div></div>
        <div className="ch-grid2"><Trend title="Percentage in each examination" items={history.map(h => ({ label: h.exam.exam_name, value: h.r.percent, detail: h.exam.academic_year }))}/><Bars title="Average by subject" items={bySubject.map(s => ({ label: s.subject, value: s.average, detail: s.students + (s.students === 1 ? ' paper' : ' papers') }))}/>{byYear.length > 1 && <Bars title="Academic years" items={byYear}/>}</div>
        <h3 className="pg-section">Examinations</h3>
        {[...history].reverse().map((h, i) => <details key={h.exam.id} className="pf-exam" open={i === 0}><summary><b>{h.exam.exam_name}</b><span>{h.exam.academic_year} · {className(h.r.standard, h.r.section)}</span><span className="num">{h.r.got} / {h.r.max}</span><span className="num">{pct(h.r.percent)}</span><span>Grade {h.r.grade}</span><span>{h.r.rank ? 'Rank ' + h.r.rank : 'Not ranked'}</span><Badge tone={TONE[h.r.status]}>{h.r.status}</Badge></summary>
          <div className="pg-table"><table><thead><tr><th>Subject</th><th>Date</th><th className="num">Marks</th><th className="num">Maximum</th><th className="num">Percentage</th><th>Result</th></tr></thead><tbody>{paperRows(h).map(x => <tr key={x.p.id}><td><b>{x.p.subject_name}</b>{x.m.remarks && <small>{x.m.remarks}</small>}</td><td>{day(x.p.exam_date)}</td><td className="num">{shown(x.m)}</td><td className="num">{x.p.max_marks}</td><td className="num">{pct(x.share)}</td><td><Badge tone={x.ok ? 'green' : 'red'}>{x.m.is_absent ? 'Absent' : x.ok ? 'Pass' : 'Fail'}</Badge></td></tr>)}</tbody></table></div></details>)}
      </>}
    </DetailView>
  }

  // ---------- a class ----------
  const cols = heads(now.papers), summaries = subjectSummaries(now.papers, marks), average = complete.length ? complete.reduce((t, r) => t + r.percent, 0) / complete.length : 0, best = complete[0], open = ofStandard.filter(p => (!sec || p.section_name === sec) && (!sub || p.subject_name === sub) && !counts(p)).length
  const documents: PanelDocument[] = !exam ? [] : [
    { id: 'class', label: 'Class results', build: s => { const v = view(s === 'all'), h = heads(v.papers); return !v.visible.length ? 'There are no results for this selection.' : { title: 'Class results', academicYear: exam.academic_year, filters: s === 'all' ? '' : describeFilters(fields), fileName: 'Results ' + exam.exam_name + ' ' + (s === 'all' ? std : group), orientation: h.length > 4 ? 'landscape' : 'auto', sections: [{ name: s === 'all' ? std : group, blocks: [{ kind: 'facts', items: [['Examination', exam.exam_name], ['Class', s === 'all' ? std : group], ['Students', v.visible.length], ['Class average', pct(average)]] }, { kind: 'table', head: ['Rank', 'Roll no.', 'Student', ...(s !== 'all' && sec ? [] : ['Section']), ...h, 'Total', '%', 'Grade', 'Result'], rows: v.visible.map(r => [r.rank, rollOf(r.student), nameOf(r.student), ...(s !== 'all' && sec ? [] : [r.section]), ...h.map(x => shown(markOf(r, v.papers, x))), r.got + ' / ' + r.max, Math.round(r.percent * 10) / 10, r.grade, r.status]) }] }] } } },
    { id: 'subjects', label: 'Subject summary', build: s => { const v = view(s === 'all'), l = subjectSummaries(v.papers, marks); return !l.length ? 'There are no results for this selection.' : { title: 'Subject summary', academicYear: exam.academic_year, filters: s === 'all' ? '' : describeFilters(fields.filter(f => f.key !== 'student')), fileName: 'Subjects ' + exam.exam_name + ' ' + std, sections: [{ name: 'Subjects', blocks: [{ kind: 'facts', items: [['Examination', exam.exam_name], ['Class', s === 'all' ? std : group]] }, { kind: 'table', head: ['Subject', 'Students', 'Absent', 'Average', 'Highest', 'Passed'], rows: l.map(x => [x.subject, x.students, x.absent, pct(x.average), pct(x.highest), pct(x.passPercent)]) }] }] } } },
  ]
  const list = now.visible.slice(page * PAGE, page * PAGE + PAGE)
  return <section className="workspace-panel">
    <PageHead title="Student performance" text={exam ? exam.exam_name + ' · ' + group + (sub ? ' · ' + sub : '') + ' · ' + exam.academic_year : 'Results come from the marks saved in Mark Entry.'}><FilterPanel schoolId={schoolId} fields={fields} documents={documents}/></PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {loading ? <div className="pg-empty">Loading results…</div> : !now.list.length ? <div className="pg-empty"><b>{exam ? 'No submitted marks for ' + group : 'No results in ' + year}</b>{exam ? 'Results appear here once the marks are submitted in Mark Entry.' : 'Choose another academic year in the filter.'}</div> : <>
      {open > 0 && <p className="pg-note">{open} {open === 1 ? 'paper of this class is' : 'papers of this class are'} not submitted yet and not counted here.</p>}
      {source === 'all' && <p className="pg-note is-warn">Saved drafts are included, so these results can still change.</p>}
      <div className="pg-stats"><div><b>{pct(average)}</b><span>Class average</span></div><div><b>{complete.length ? pct(complete.filter(r => r.status === 'Pass').length / complete.length * 100) : '—'}</b><span>Passed</span></div><div><b>{best ? pct(best.percent) : '—'}</b><span>Highest{best ? ', ' + nameOf(best.student) : ''}</span></div><div><b>{now.list.length}</b><span>Students with marks</span></div></div>
      <div className="ch-grid2"><Bars title="Average by subject" items={summaries.map(s => ({ label: s.subject, value: s.average, detail: 'highest ' + pct(s.highest) }))}/><Bars title="Passed by subject" items={summaries.map(s => ({ label: s.subject, value: s.passPercent, detail: s.absent + ' absent' }))}/></div>
      <h3 className="pg-section">Students</h3>
      <div className="pg-table"><table><thead><tr><th className="num">Rank in {group}</th><th>Student</th>{!sec && sections.length > 0 && <th>Section</th>}{cols.map(c => <th key={c} className="num">{c}</th>)}<th className="num">Total</th><th className="num">%</th><th>Grade</th><th>Result</th><th/></tr></thead><tbody>{list.map(r => <tr key={r.student + r.section}><td className="num">{r.rank ?? '—'}</td><td><b>{nameOf(r.student)}</b><small>{r.student}{rollOf(r.student) && ' · Roll ' + rollOf(r.student)}</small></td>{!sec && sections.length > 0 && <td>{r.section}</td>}{cols.map(c => <td key={c} className="num">{shown(markOf(r, now.papers, c))}</td>)}<td className="num">{r.got} / {r.max}</td><td className="num">{Math.round(r.percent * 10) / 10}</td><td>{r.grade}</td><td><Badge tone={TONE[r.status]}>{r.status}</Badge></td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + nameOf(r.student)} onClick={() => setOpenId(r.student)}>View</button></td></tr>)}</tbody></table></div>
      {!now.visible.length && <div className="pg-empty"><b>No student matches the search</b></div>}
      {now.visible.length > PAGE && <div className="pg-actions"><button type="button" className="pg-view" aria-label="Previous page" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={14}/></button><span>{page * PAGE + 1} to {Math.min(now.visible.length, page * PAGE + PAGE)} of {now.visible.length}</span><button type="button" className="pg-view" aria-label="Next page" disabled={(page + 1) * PAGE >= now.visible.length} onClick={() => setPage(page + 1)}><ChevronRight size={14}/></button></div>}
    </>}
  </section>
}
