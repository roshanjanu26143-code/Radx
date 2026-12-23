import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Plus, Wand2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { pageAll } from '../../lib/pageAll'
import DetailView from '../common/DetailView'
import { arrange, examDays, lineKey, planProblems, toLines, toPapers, type Line } from './plan'
import { addMinutes, byStandard, className, day, EXAM_TYPES, isoDate, length, minutes, natural, sectionsOf, type Exam, type Paper, type Standard } from './shared'
import './exams.css'

type Subject = { standard_name: string; subject_name: string; group_name: string | null }
const later = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDate(d) }

/** Name, classes, subjects, then dates. The papers can be arranged automatically and changed one by one. */
export default function ExamEditor({ schoolId, academicYear, standards, exam, papers, onClose, onSaved }: { schoolId: string; academicYear: string; standards: Standard[]; exam: Exam | null; papers: Paper[]; onClose: () => void; onSaved: (id: string, problems: number) => void }) {
  const [head, setHead] = useState({ name: exam?.exam_name || '', type: exam?.exam_type || 'Unit Test', start: exam?.start_date || later(7), end: exam?.end_date || later(21), instructions: exam?.instructions || '' })
  const [lines, setLines] = useState<Line[]>(() => toLines(papers)), [subjects, setSubjects] = useState<Subject[]>([])
  const [plan, setPlan] = useState({ first: '09:30', second: '14:00', length: 120, max: 100, pass: 35, two: false }), [off, setOff] = useState<string[]>([]), [dayOff, setDayOff] = useState('')
  const [error, setError] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [touched, setTouched] = useState(false)
  const year = exam?.academic_year || academicYear
  const [classes, setClasses] = useState<Record<string, string[]>>(() => {
    const out: Record<string, string[]> = {}, list = [...(exam?.classes || []), ...papers.map(p => ({ standard: p.standard_name, section: p.section_name }))]
    for (const c of list) out[c.standard] = [...new Set([...(out[c.standard] || []), c.section])]
    return out
  })
  useEffect(() => { void pageAll<Subject>((a, b) => supabase.from('school_academic_subjects').select('standard_name,subject_name,group_name').eq('school_id', schoolId).eq('academic_year', year).eq('is_active', true).order('subject_name').order('id').range(a, b)).then(setSubjects).catch(e => setError(e.message)) }, [schoolId, year])

  const change = (next: Line[] | ((l: Line[]) => Line[])) => { setTouched(true); setLines(next) }
  const patch = (key: string, v: Partial<Line>) => change(l => l.map(x => x.key === key ? { ...x, ...v } : x))
  const subjectsOf = (name: string) => subjects.filter(s => s.standard_name === name)
  /** A subject of an academic group is written only by the sections of that group. */
  const allowed = (standard: string, subject: string, chosen: string[]) => {
    const groups = subjectsOf(standard).filter(s => s.subject_name === subject).map(s => s.group_name || ''), of = standards.find(s => s.name === standard)?.groupSections
    if (!of || !groups.length || groups.includes('')) return chosen
    const list = chosen.filter(s => groups.some(g => of[g]?.includes(s))); return list.length ? list : chosen
  }
  const newLine = (standard: string, subject: string, sections: string[]): Line => ({ key: lineKey(), standard, subject, sections: allowed(standard, subject, sections), date: '', start: '', end: '', max: plan.max, pass: plan.pass, note: '' })
  const setStandard = (s: Standard, sections: string[] | null) => {
    setTouched(true)
    setClasses(c => { const next = { ...c }; if (sections) next[s.name] = sections; else delete next[s.name]; return next })
    setLines(l => {
      if (!sections) return l.filter(x => x.standard !== s.name)
      const before = classes[s.name]
      if (!before) return [...l, ...[...new Set(subjectsOf(s.name).map(x => x.subject_name))].map(x => newLine(s.name, x, sections))]
      const added = sections.filter(x => !before.includes(x))
      return l.flatMap(x => { if (x.standard !== s.name) return [x]; const list = [...x.sections.filter(v => sections.includes(v)), ...allowed(s.name, x.subject, sections).filter(v => added.includes(v) && !l.some(o => o.key !== x.key && o.standard === s.name && o.subject === x.subject))]; return list.length ? [{ ...x, sections: [...new Set(list)].sort(natural) }] : [] })
    })
  }
  const problems = useMemo(() => planProblems(lines, head.start, head.end), [lines, head.start, head.end]), bad = new Set(problems.map(p => p.key)), messages = problems.filter(p => p.message)
  const auto = () => {
    const days = examDays(head.start, head.end, off), slots = [{ start: plan.first, minutes: plan.length }, ...(plan.two ? [{ start: plan.second, minutes: plan.length }] : [])]
    if (!days.length) { setError('There is no working day between the start and the end date.'); return }
    if (plan.two && minutes(plan.second) < minutes(plan.first) + plan.length) { setError('The second paper starts before the first one ends.'); return }
    if (!addMinutes(slots[slots.length - 1].start, plan.length)) { setError('The paper would run past midnight. Choose an earlier time.'); return }
    const result = arrange(lines.map(l => ({ ...l, date: '', start: '', end: '' })), days, slots)
    change(result.lines); setError('')
    setNote(result.missing.length ? result.missing.length + (result.missing.length === 1 ? ' paper did' : ' papers did') + ' not fit. Choose a later end date' + (plan.two ? '.' : ' or two papers a day.') : 'Papers arranged over ' + new Set(result.lines.map(l => l.date)).size + ' days, without Sundays' + (off.length ? ' and the days off.' : '.'))
  }
  const save = async () => {
    if (head.name.trim().length < 2) { setError('Enter the name of the examination.'); return }
    const undated = lines.filter(l => !l.date || !l.start || !l.end)
    if (undated.length) { setError('Give every paper a date and time first, or remove it. ' + undated.length + ' still open.'); return }
    setBusy(true); setError('')
    const { data, error: failed } = await supabase.rpc('save_school_exam', {
      p_school_id: schoolId, p_exam: { id: exam?.id || '', academic_year: year, exam_name: head.name, exam_type: head.type, start_date: head.start, end_date: head.end, instructions: head.instructions, classes: Object.entries(classes).flatMap(([standard, list]) => (list.length ? list : ['']).map(section => ({ standard, section }))) }, p_papers: toPapers(lines),
    })
    setBusy(false); if (failed) { setError(failed.message); return }
    const r = data as { id: string; problems: unknown[] }; onSaved(r.id, r.problems.length)
  }
  const chosen = Object.keys(classes).sort(byStandard)
  return <DetailView title={exam ? 'Edit ' + exam.exam_name : 'New examination'} subtitle={'Academic year ' + year} back={exam ? exam.exam_name : 'Exam schedule'} onBack={() => touched ? setLeaving(true) : onClose()} actions={<button type="button" className="primary-action" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save draft'}</button>}>
    {leaving && <div className="pg-note is-warn" role="alert">Leave without saving your changes?<div className="pg-actions"><button type="button" className="secondary-action" onClick={onClose}>Leave</button><button type="button" className="secondary-action" onClick={() => setLeaving(false)}>Stay here</button></div></div>}
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    <div className="pg-form" onChange={() => setTouched(true)}>
      <label>Examination name<input value={head.name} maxLength={120} placeholder="For example Quarterly examination" onChange={e => setHead({ ...head, name: e.target.value })}/></label>
      <label>Exam type<select value={head.type} onChange={e => setHead({ ...head, type: e.target.value })}>{EXAM_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Start date<input type="date" value={head.start} onChange={e => setHead({ ...head, start: e.target.value, end: head.end < e.target.value ? e.target.value : head.end })}/></label>
      <label>End date<input type="date" value={head.end} min={head.start} onChange={e => setHead({ ...head, end: e.target.value })}/></label>
      <label className="is-wide">Instructions for students<textarea rows={3} maxLength={4000} value={head.instructions} onChange={e => setHead({ ...head, instructions: e.target.value })}/></label>
    </div>
    <h3 className="pg-section">Standards and sections</h3>
    <div className="an-targets">{standards.map(s => { const list = sectionsOf(s), on = classes[s.name]; return <div key={s.name}><b>{s.name}</b><div className="pg-chips"><button type="button" aria-label={s.name + ' all sections'} aria-pressed={!!on && on.length === Math.max(1, list.length)} onClick={() => setStandard(s, on && on.length === Math.max(1, list.length) ? null : list.length ? list : [''])}>{list.length ? 'All sections' : 'Whole standard'}</button>{list.map(x => <button key={x} type="button" aria-label={s.name + ' ' + x} aria-pressed={!!on?.includes(x)} onClick={() => { const next = on?.includes(x) ? on.filter(v => v !== x) : [...(on || []), x].sort(natural); setStandard(s, next.length ? next : null) }}>{x}</button>)}</div></div> })}</div>
    {chosen.length > 0 && <>
      <h3 className="pg-section">Arrange the papers</h3>
      <div className="pg-form">
        <label>Papers a day<select value={plan.two ? '2' : '1'} onChange={e => setPlan({ ...plan, two: e.target.value === '2' })}><option value="1">One</option><option value="2">Two</option></select></label>
        <label>{plan.two ? 'First paper starts' : 'Papers start'}<input type="time" value={plan.first} onChange={e => setPlan({ ...plan, first: e.target.value || plan.first })}/></label>
        {plan.two && <label>Second paper starts<input type="time" value={plan.second} onChange={e => setPlan({ ...plan, second: e.target.value || plan.second })}/></label>}
        <label>Duration in minutes<input type="number" min={15} max={600} step={5} value={plan.length} onChange={e => setPlan({ ...plan, length: Math.min(600, Math.max(15, Number(e.target.value) || 15)) })}/></label>
        <label>Days off<input type="date" min={head.start} max={head.end} value={dayOff} onChange={e => { const v = e.target.value; setDayOff(''); if (v && !off.includes(v)) setOff([...off, v].sort()) }}/></label>
        {off.length > 0 && <div className="pg-chips is-wide">{off.map(d => <button key={d} type="button" aria-label={'Remove day off ' + day(d)} onClick={() => setOff(off.filter(x => x !== d))}>{day(d)} <X size={13}/></button>)}</div>}
        <label>Maximum marks<input type="number" min={1} max={1000} value={plan.max} onChange={e => setPlan({ ...plan, max: Number(e.target.value) })}/></label>
        <label>Pass marks<input type="number" min={0} max={plan.max} value={plan.pass} onChange={e => setPlan({ ...plan, pass: Number(e.target.value) })}/></label>
        <div className="pg-actions is-wide"><button type="button" className="secondary-action" disabled={!lines.length} onClick={auto}><Wand2 size={15}/> Arrange dates</button><button type="button" className="secondary-action" disabled={!lines.length || plan.pass > plan.max} onClick={() => change(l => l.map(x => ({ ...x, max: plan.max, pass: plan.pass })))}>Use these marks for all papers</button>{note && <span role="status">{note}</span>}</div>
      </div>
      {messages.length > 0 && lines.some(l => l.date) && <div className="pg-note is-error ex-conflicts" role="alert"><b><AlertTriangle size={14}/> {messages.length === 1 ? 'One conflict' : messages.length + ' conflicts'}</b><ul>{messages.slice(0, 20).map((m, i) => <li key={i}>{m.message}</li>)}{messages.length > 20 && <li>and {messages.length - 20} more</li>}</ul></div>}
      {chosen.map(name => { const mine = lines.filter(l => l.standard === name).sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.start.localeCompare(b.start)), left = [...new Set(subjectsOf(name).map(s => s.subject_name))].filter(s => classes[name].some(sec => !mine.some(l => l.subject === s && l.sections.includes(sec)))); return <section key={name}>
        <h3 className="pg-section">{className(name, classes[name].filter(Boolean).join(', '))}</h3>
        {!subjectsOf(name).length && !mine.length && <p className="pg-note">{name} has no subjects in {year}. Add them under Academic, Subjects.</p>}
        {mine.length > 0 && <div className="pg-table ex-lines"><table><thead><tr><th>Subject</th><th>Sections</th><th>Date</th><th>Starts</th><th>Ends</th><th>Duration</th><th>Max.</th><th>Pass</th><th/></tr></thead><tbody>{mine.map(l => <tr key={l.key} className={bad.has(l.key) && lines.some(x => x.date) ? 'is-bad' : ''}>
          <td><b>{l.subject}</b><input aria-label={'Note for ' + l.subject} placeholder="Instructions for this paper" value={l.note} maxLength={500} onChange={e => patch(l.key, { note: e.target.value })}/></td>
          <td><div className="pg-chips">{classes[name].filter(Boolean).map(s => <button key={s} type="button" aria-label={l.subject + ' section ' + s} aria-pressed={l.sections.includes(s)} disabled={l.sections.length === 1 && l.sections[0] === s} onClick={() => patch(l.key, { sections: l.sections.includes(s) ? l.sections.filter(x => x !== s) : [...l.sections, s].sort(natural) })}>{s}</button>)}{!classes[name].filter(Boolean).length && 'All'}</div></td>
          <td><input type="date" aria-label={l.subject + ' date'} min={head.start} max={head.end} value={l.date} onChange={e => patch(l.key, { date: e.target.value })}/></td>
          <td><input type="time" aria-label={l.subject + ' starts'} value={l.start} onChange={e => patch(l.key, { start: e.target.value, end: l.start && l.end && minutes(l.end) > minutes(l.start) && e.target.value ? addMinutes(e.target.value, minutes(l.end) - minutes(l.start)) || l.end : l.end })}/></td>
          <td><input type="time" aria-label={l.subject + ' ends'} value={l.end} onChange={e => patch(l.key, { end: e.target.value })}/></td><td>{length(l.start, l.end)}</td>
          <td><input type="number" min={1} aria-label={l.subject + ' maximum marks'} value={l.max} onChange={e => patch(l.key, { max: Number(e.target.value) })}/></td><td><input type="number" min={0} aria-label={l.subject + ' pass marks'} value={l.pass} onChange={e => patch(l.key, { pass: Number(e.target.value) })}/></td>
          <td><button type="button" className="pg-view" aria-label={'Remove ' + l.subject + ' from ' + name} onClick={() => change(x => x.filter(o => o.key !== l.key))}><X size={14}/></button></td></tr>)}</tbody></table></div>}
        {left.length > 0 && <div className="pg-chips ex-add">{left.map(s => <button key={s} type="button" onClick={() => change(l => [...l, newLine(name, s, classes[name].filter(sec => !l.some(o => o.standard === name && o.subject === s && o.sections.includes(sec))))])}><Plus size={13}/> {s}</button>)}</div>}
      </section> })}
    </>}
  </DetailView>
}
