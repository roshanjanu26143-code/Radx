import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { pageAll } from '../../lib/pageAll'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { PersonPhoto } from '../peoples/photos'
import type { Person } from '../peoples/types'

type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
type Assignment = { id: string; teacher_person_id: string; standard_name: string; section_name: string; subject_name: string | null }
type Subject = { id: string; standard_name: string; subject_name: string; group_name: string | null }
type Requirement = { standard_name: string; section_name: string; subject_id: string; weekly_periods: number }
type Lesson = { teacher_person_id: string | null; standard_name: string; section_name: string; subject_id: string }
type Limit = { teacher_person_id: string; max_daily_periods: number; max_weekly_periods: number }
const CLASS_TEACHER = '__class_teacher'
const standardNumber = (name: string) => Number((name.match(/\d+/) || [])[0] || 0)
/** The teaching range set when the teacher was created. No range means every standard. */
const inRange = (range: string, standard: string) => {
  if (!range) return true
  if (range === 'KG - UKG') return /kg|kindergarten/i.test(standard)
  const [min, max] = range.split('-').map(v => Number(v.trim())), n = standardNumber(standard)
  return n >= min && n <= max
}
const sectionsOf = (s?: Standard) => !s ? [] : s.sections?.length ? s.sections : [...new Set(Object.values(s.groupSections || {}).flat())]

export default function TeacherAllotment({ schoolId, academicYear, records, standards, notify }: { schoolId: string; academicYear: string; records: Person[]; standards: Standard[]; notify: (message: string) => void }) {
  const [rows, setRows] = useState<Assignment[]>([]), [subjects, setSubjects] = useState<Subject[]>([]), [needs, setNeeds] = useState<Requirement[]>([]), [lessons, setLessons] = useState<Lesson[]>([]), [limits, setLimits] = useState<Limit[]>([])
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [openId, setOpenId] = useState(''), [moving, setMoving] = useState<{ row: Assignment; to: string } | null>(null), [removing, setRemoving] = useState('')
  const [search, setSearch] = useState(''), [standard, setStandard] = useState(''), [section, setSection] = useState(''), [subject, setSubject] = useState(''), [state, setState] = useState('Any')
  const [form, setForm] = useState({ standard: '', sections: [] as string[], subjects: [] as string[] })
  const teachers = useMemo(() => records.filter(p => p.type === 'Teacher').sort((a, b) => a.name.localeCompare(b.name)), [records])

  const load = useCallback(async () => {
    try {
      const [a, s, n, t, l] = await Promise.all([
        pageAll<Assignment>((f, to) => supabase.from('school_teacher_class_assignments').select('id,teacher_person_id,standard_name,section_name,subject_name').eq('school_id', schoolId).eq('is_active', true).order('id').range(f, to)),
        pageAll<Subject>((f, to) => supabase.from('school_academic_subjects').select('id,standard_name,subject_name,group_name').eq('school_id', schoolId).eq('academic_year', academicYear).eq('is_active', true).order('subject_name').order('id').range(f, to)),
        pageAll<Requirement>((f, to) => supabase.from('school_subject_period_requirements').select('standard_name,section_name,subject_id,weekly_periods').eq('school_id', schoolId).eq('academic_year', academicYear).eq('is_active', true).order('id').range(f, to)),
        pageAll<Lesson>((f, to) => supabase.from('school_academic_timetable').select('teacher_person_id,standard_name,section_name,subject_id').eq('school_id', schoolId).eq('academic_year', academicYear).order('id').range(f, to)),
        pageAll<Limit>((f, to) => supabase.from('school_teacher_workload_limits').select('teacher_person_id,max_daily_periods,max_weekly_periods').eq('school_id', schoolId).order('teacher_person_id').range(f, to)),
      ])
      setRows(a); setSubjects(s); setNeeds(n); setLessons(t); setLimits(l); setError('')
    } catch (e) { setError((e as Error).message) }
    setLoading(false)
  }, [schoolId, academicYear])
  useEffect(() => { void load() }, [load])

  const subjectId = useMemo(() => new Map(subjects.map(s => [s.standard_name + '|' + s.subject_name.toLowerCase(), s.id])), [subjects])
  const planned = (a: Assignment) => a.subject_name ? needs.filter(n => n.standard_name === a.standard_name && n.section_name === a.section_name && n.subject_id === subjectId.get(a.standard_name + '|' + a.subject_name!.toLowerCase())).reduce((t, n) => t + Number(n.weekly_periods || 0), 0) : 0
  const load_ = (id: string) => {
    const mine = rows.filter(r => r.teacher_person_id === id), limit = limits.find(l => l.teacher_person_id === id)
    return { mine, planned: mine.reduce((t, a) => t + planned(a), 0), scheduled: lessons.filter(l => l.teacher_person_id === id).length, max: limit?.max_weekly_periods ?? 30, maxDaily: limit?.max_daily_periods ?? 6 }
  }
  const label = (a: Assignment) => a.standard_name + ' ' + a.section_name + ' · ' + (a.subject_name || 'Class teacher')
  const nameOf = (id: string) => teachers.find(t => t.id === id)?.name || id
  const loadBadge = (w: ReturnType<typeof load_>) => { const top = Math.max(w.planned, w.scheduled); return <Badge tone={top > w.max ? 'red' : top >= w.max * .9 ? 'amber' : top ? 'green' : 'grey'}>{top > w.max ? 'Over the limit' : top >= w.max * .9 ? 'Nearly full' : top ? 'Within limit' : 'No periods yet'}</Badge> }

  const fields: FilterField[] = [
    { key: 'search', label: 'Teacher', type: 'search', value: search, onChange: setSearch, placeholder: 'Name or teacher ID' },
    { key: 'standard', label: 'Standard', value: standard, onChange: v => { setStandard(v); setSection('') }, options: [{ value: '', label: 'All' }, ...standards.map(s => s.name)] },
    { key: 'section', label: 'Section', value: section, onChange: setSection, options: [{ value: '', label: 'All' }, ...new Set(standards.filter(s => !standard || s.name === standard).flatMap(sectionsOf))] },
    { key: 'subject', label: 'Subject', value: subject, onChange: setSubject, options: [{ value: '', label: 'All' }, ...new Set(rows.flatMap(r => r.subject_name || []))].sort((a, b) => typeof a !== 'string' ? -1 : typeof b !== 'string' ? 1 : a.localeCompare(b)) },
    { key: 'state', label: 'Allotment', value: state, onChange: setState, options: ['Any', 'Allotted', 'Not allotted'] },
  ]
  const visible = teachers.filter(t => {
    const mine = rows.filter(r => r.teacher_person_id === t.id), q = search.trim().toLowerCase()
    return (!q || (t.name + ' ' + t.id).toLowerCase().includes(q)) && (state === 'Any' || (state === 'Allotted') === mine.length > 0)
      && (!(standard || section || subject) || mine.some(r => (!standard || r.standard_name === standard) && (!section || r.section_name === section) && (!subject || r.subject_name === subject)))
  })

  const act = async (run: () => PromiseLike<{ error: { message: string } | null; data?: unknown }>, done: (data: unknown) => string) => {
    setBusy(true); setError('')
    const { error: failed, data } = await run(); setBusy(false)
    if (failed) { setError(failed.message); return false }
    notify(done(data)); await load(); return true
  }
  const open = teachers.find(t => t.id === openId)
  if (open) {
    const w = load_(open.id), range = open.details.teaching_range || '', eligible = standards.filter(s => inRange(range, s.name)), chosen = eligible.find(s => s.name === form.standard)
    const taken = (sec: string, sub: string) => rows.find(r => r.standard_name === form.standard && r.section_name === sec && (r.subject_name || CLASS_TEACHER).toLowerCase() === sub.toLowerCase())
    const wanted = form.sections.flatMap(sec => form.subjects.map(sub => ({ sec, sub, by: taken(sec, sub) }))), clashes = wanted.filter(x => x.by && x.by.teacher_person_id !== open.id), fresh = wanted.filter(x => !x.by)
    const assign = async (event: FormEvent) => {
      event.preventDefault(); if (!fresh.length || clashes.length) return
      setBusy(true); setError('')
      // An allotment that was removed earlier is switched on again instead of being stored twice.
      const { data: old, error: failed } = await supabase.from('school_teacher_class_assignments').select('id,section_name,subject_name').eq('school_id', schoolId).eq('teacher_person_id', open.id).eq('standard_name', form.standard).eq('is_active', false)
      let problem = failed?.message || ''
      const back = fresh.flatMap(x => (old || []).find(o => o.section_name === x.sec && (o.subject_name || CLASS_TEACHER) === x.sub)?.id || []), add = fresh.filter(x => !(old || []).some(o => o.section_name === x.sec && (o.subject_name || CLASS_TEACHER) === x.sub))
      if (!problem && back.length) problem = (await supabase.from('school_teacher_class_assignments').update({ is_active: true, updated_at: new Date().toISOString() }).eq('school_id', schoolId).in('id', back)).error?.message || ''
      if (!problem && add.length) problem = (await supabase.from('school_teacher_class_assignments').insert(add.map(x => ({ school_id: schoolId, teacher_person_id: open.id, standard_name: form.standard, section_name: x.sec, subject_name: x.sub === CLASS_TEACHER ? null : x.sub })))).error?.message || ''
      setBusy(false); await load()
      if (problem) { setError(problem); return }
      notify(fresh.length + (fresh.length === 1 ? ' allotment saved.' : ' allotments saved.')); setForm(f => ({ ...f, sections: [], subjects: [] }))
    }
    const flip = (key: 'sections' | 'subjects', v: string) => setForm(f => ({ ...f, [key]: f[key].includes(v) ? f[key].filter(x => x !== v) : [...f[key], v] }))
    return <DetailView title={open.name} subtitle={open.id + (range ? ' · Teaches ' + range : '')} back="All teachers" onBack={() => { setOpenId(''); setMoving(null); setRemoving(''); setError('') }} badge={loadBadge(w)}
      actions={<FilterPanel schoolId={schoolId} documents={[{ id: 'one', label: 'Allotment of this teacher', scopes: ['all'], build: () => w.mine.length ? tableDoc({ title: 'Teacher allotment', academicYear, fileName: 'Allotment ' + open.name, facts: [['Teacher', open.name], ['Teacher ID', open.id], ['Planned periods a week', w.planned], ['Periods in timetable', w.scheduled], ['Weekly limit', w.max]], head: ['Standard', 'Section', 'Subject', 'Periods a week'], rows: w.mine.map(a => [a.standard_name, a.section_name, a.subject_name || 'Class teacher', a.subject_name ? planned(a) : '—']) }) : 'This teacher has no allotments yet.' }]}/>}>
      <Facts items={[['Planned periods a week', w.planned], ['Periods in timetable', w.scheduled], ['Weekly limit', w.max], ['Daily limit', w.maxDaily]]}/>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}
      <h3 className="pg-section">Current allotments</h3>
      {w.mine.length ? <div className="pg-table"><table><thead><tr><th>Standard</th><th>Subject</th><th className="num">Periods a week</th><th/></tr></thead><tbody>{w.mine.map(a => <tr key={a.id}><td><b>{a.standard_name} {a.section_name}</b></td><td>{a.subject_name || <Badge tone="blue">Class teacher</Badge>}</td><td className="num">{a.subject_name ? planned(a) || 'Not set' : '—'}</td><td className="num">
        {moving?.row.id === a.id ? <span className="pg-row" style={{ justifyContent: 'flex-end' }}><select className="pg-input" style={{ width: 200 }} aria-label="New teacher" value={moving.to} onChange={e => setMoving({ row: a, to: e.target.value })}><option value="">{teachers.some(t => t.id !== open.id && inRange(t.details.teaching_range || '', a.standard_name)) ? 'Choose the new teacher' : 'No other teacher covers ' + a.standard_name}</option>{teachers.filter(t => t.id !== open.id && inRange(t.details.teaching_range || '', a.standard_name)).map(t => { const x = load_(t.id); return <option key={t.id} value={t.id}>{t.name} ({Math.max(x.planned, x.scheduled)} of {x.max} periods)</option> })}</select>
          <button type="button" className="pg-view" disabled={!moving.to || busy} onClick={() => void act(() => supabase.rpc('reassign_teacher_allotment', { p_school_id: schoolId, p_assignment_id: a.id, p_teacher_person_id: moving.to }), n => label(a) + ' is now with ' + nameOf(moving.to) + '.' + (Number(n) ? ' ' + n + ' timetable periods moved too.' : '')).then(ok => { if (ok) setMoving(null) })}>Save</button><button type="button" className="pg-view" onClick={() => setMoving(null)}>Cancel</button></span>
          : removing === a.id ? <span className="pg-row" style={{ justifyContent: 'flex-end' }}>Remove this allotment?<button type="button" className="pg-view is-danger" disabled={busy} onClick={() => void act(() => supabase.from('school_teacher_class_assignments').update({ is_active: false, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', a.id), () => label(a) + ' removed.').then(() => setRemoving(''))}>Remove</button><button type="button" className="pg-view" onClick={() => setRemoving('')}>Keep</button></span>
            : <span className="pg-row" style={{ justifyContent: 'flex-end' }}><button type="button" className="pg-view" onClick={() => { setMoving({ row: a, to: '' }); setRemoving('') }}>Reassign</button><button type="button" className="pg-view is-danger" onClick={() => { setRemoving(a.id); setMoving(null) }}>Remove</button></span>}</td></tr>)}</tbody></table></div>
        : <div className="pg-empty"><b>No allotments yet</b>Choose a standard below.</div>}
      <h3 className="pg-section">Add allotments</h3>
      <form className="pg-form" onSubmit={assign}>
        <label>Standard<select value={form.standard} onChange={e => setForm({ standard: e.target.value, sections: [], subjects: [] })}><option value="">Choose a standard</option>{eligible.map(s => <option key={s.name}>{s.name}</option>)}</select></label>
        {chosen && <><div className="pg-field is-wide">Sections<div className="pg-chips">{sectionsOf(chosen).map(s => <button key={s} type="button" aria-pressed={form.sections.includes(s)} onClick={() => flip('sections', s)}>{s}</button>)}{!sectionsOf(chosen).length && 'Add sections under Academic, Standards first.'}</div></div>
          <div className="pg-field is-wide">Subjects<div className="pg-chips">{[CLASS_TEACHER, ...new Set(subjects.filter(s => s.standard_name === chosen.name).map(s => s.subject_name))].map(s => <button key={s} type="button" aria-pressed={form.subjects.includes(s)} onClick={() => flip('subjects', s)}>{s === CLASS_TEACHER ? 'Class teacher' : s}</button>)}</div></div></>}
        {clashes.length > 0 && <div className="pg-note is-warn is-wide" role="alert">Already allotted. Open that teacher and use Reassign, or change your choice.<ul>{clashes.map(x => <li key={x.sec + x.sub}>{form.standard} {x.sec} · {x.sub === CLASS_TEACHER ? 'Class teacher' : x.sub}: {nameOf(x.by!.teacher_person_id)}</li>)}</ul></div>}
        <div className="pg-actions is-wide"><button className="primary-action" disabled={busy || !fresh.length || clashes.length > 0}>{busy ? 'Saving…' : fresh.length ? 'Save ' + fresh.length + (fresh.length === 1 ? ' allotment' : ' allotments') : 'Save allotments'}</button></div>
      </form>
    </DetailView>
  }
  return <section className="workspace-panel">
    <PageHead title="Teacher allotment" text="Give teachers their standards, sections and subjects. The timetable uses these allotments.">
      <FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'list', label: 'Teacher allotment', build: scope => tableDoc({ title: 'Teacher allotment', academicYear, fileName: 'Teacher allotment', filters: scope === 'filtered' ? describeFilters(fields) : undefined, head: ['Teacher', 'Teacher ID', 'Class teacher of', 'Subjects', 'Planned periods', 'In timetable', 'Limit'], widths: [16, 11, 14, 32, 9, 9, 8], rows: (scope === 'all' ? teachers : visible).map(t => { const w = load_(t.id); return [t.name, t.id, w.mine.filter(a => !a.subject_name).map(a => a.standard_name + ' ' + a.section_name).join(', '), w.mine.filter(a => a.subject_name).map(a => a.standard_name + ' ' + a.section_name + ' ' + a.subject_name).join(', '), w.planned, w.scheduled, w.max] }) }) }]}/>
    </PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {loading ? <div className="pg-empty">Loading allotments…</div> : visible.length ? <div className="pg-table"><table><thead><tr><th>Teacher</th><th>Class teacher of</th><th>Subjects</th><th className="num">Periods a week</th><th>Workload</th><th/></tr></thead><tbody>{visible.map(t => { const w = load_(t.id), list = w.mine.filter(a => a.subject_name); return <tr key={t.id}><td><div className="pg-row"><PersonPhoto name={t.name} path={t.photo}/><div><b>{t.name}</b><small>{t.id}</small></div></div></td><td>{w.mine.filter(a => !a.subject_name).map(a => a.standard_name + ' ' + a.section_name).join(', ') || '—'}</td><td>{list.length ? list.slice(0, 3).map(a => a.standard_name + ' ' + a.section_name + ' ' + a.subject_name).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '') : '—'}</td><td className="num">{Math.max(w.planned, w.scheduled)} of {w.max}</td><td>{loadBadge(w)}</td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + t.name} onClick={() => { setOpenId(t.id); setForm({ standard: '', sections: [], subjects: [] }) }}>View</button></td></tr> })}</tbody></table></div>
      : <div className="pg-empty"><b>{teachers.length ? 'No teacher matches these filters' : 'No teachers yet'}</b>{!teachers.length && 'Add teachers under Admission.'}</div>}
  </section>
}
