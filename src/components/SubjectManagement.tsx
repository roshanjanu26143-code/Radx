import { allowFeature } from '../features/subscription/entitlements'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, BookOpen, CalendarCheck, CheckCircle2, Download, Eye, FileSpreadsheet, FileText, Info, Layers, Pencil, Plus, Printer, RotateCcw, Search, Sparkles, Trash2, X, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { exportSubjects, groupRows, type ExportFormat, type ExportSubjectRow } from '../utils/subjectExport'
import './SubjectManagement.css'

/* ---------- data shapes (unchanged table: school_academic_subjects) ---------- */
type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
type SubjectRow = { id: string; academic_year: string; standard_name: string; subject_code: string | null; subject_name: string; subject_type: string; group_name: string; is_active: boolean }
type Props = { schoolId: string; schoolName?: string; academicYear: string; standards: Standard[]; canManage: boolean }

/** Values allowed by the subject_type check constraint in the database. */
const CATEGORIES = ['Core', 'Language', 'Elective', 'Co-curricular', 'Practical / Lab'] as const
type SubjectKind = 'Common' | 'Optional' | 'Group-specific'
const KINDS: { value: SubjectKind; hint: string }[] = [
  { value: 'Common', hint: 'Taught to every student in the chosen standards' },
  { value: 'Optional', hint: 'Students may choose it (saved as an Elective)' },
  { value: 'Group-specific', hint: 'Only for chosen groups in Standards 11 and 12' },
]
const HIGHER = ['Standard 11', 'Standard 12']
const isHigher = (standard: string) => HIGHER.includes(standard)
const shortLabel = (standard: string) => standard.replace(/^Standard\s+/i, '')
const kindOf = (row: { subject_type: string; group_name: string }): SubjectKind => (row.group_name ? 'Group-specific' : row.subject_type === 'Elective' ? 'Optional' : 'Common')
const norm = (value: string) => value.trim().toLowerCase()
const isEnglish = (name: string) => norm(name) === 'english'

type TemplateSubject = { name: string; category: string }
/** Higher-secondary group templates. BIO-MAT follows the school's spec; the others keep the earlier recommended core lists. */
const GROUP_TEMPLATES: Record<string, TemplateSubject[]> = {
  'BIO-MAT': [
    { name: 'Tamil', category: 'Language' }, { name: 'English', category: 'Language' }, { name: 'Mathematics', category: 'Core' }, { name: 'Biology', category: 'Core' },
    { name: 'Zoology', category: 'Core' }, { name: 'Physics', category: 'Core' }, { name: 'Chemistry', category: 'Core' },
  ],
  'COMPUTER SCIENCE': [{ name: 'English', category: 'Language' }, { name: 'Physics', category: 'Core' }, { name: 'Chemistry', category: 'Core' }, { name: 'Mathematics', category: 'Core' }, { name: 'Computer Science', category: 'Core' }],
  'PURE SCIENCE': [{ name: 'English', category: 'Language' }, { name: 'Physics', category: 'Core' }, { name: 'Chemistry', category: 'Core' }, { name: 'Botany', category: 'Core' }, { name: 'Zoology', category: 'Core' }],
  'COMMERCE': [{ name: 'English', category: 'Language' }, { name: 'Accountancy', category: 'Core' }, { name: 'Commerce', category: 'Core' }, { name: 'Economics', category: 'Core' }, { name: 'History / Political Science', category: 'Core' }],
  'BUSINESS MATHS': [{ name: 'English', category: 'Language' }, { name: 'Accountancy', category: 'Core' }, { name: 'Commerce', category: 'Core' }, { name: 'Economics', category: 'Core' }, { name: 'Business Mathematics & Statistics', category: 'Core' }],
}
const templateFor = (group: string) => GROUP_TEMPLATES[group.toUpperCase().replace(/[_]+/g, ' ').trim()] || []

/** Default subjects per standard (kept from the earlier page). Standards 11 and 12 get only the shared ones; group cores come from group templates. */
const defaultSubjectsFor = (standard: string, languages: string[]): TemplateSubject[] => {
  const n = Number(standard.match(/\d+/)?.[0] || 0)
  const language = [{ name: 'English', category: 'Language' }, ...languages.map(name => ({ name, category: 'Language' }))]
  const shared = [{ name: 'Health & Physical Education (PET / PE)', category: 'Co-curricular' }, { name: 'Art Education', category: 'Co-curricular' }, { name: 'Moral Science / Value Education', category: 'Co-curricular' }, { name: 'General Knowledge (GK)', category: 'Co-curricular' }]
  if (n >= 11) return [...language, ...shared]
  if (n >= 6) return [...language, { name: 'Mathematics', category: 'Core' }, { name: 'Science', category: 'Core' }, { name: 'Social Science', category: 'Core' }, ...shared]
  return [...language, { name: 'Mathematics', category: 'Core' }, { name: 'Environmental Studies (EVS)', category: 'Core' }, ...shared]
}

/* ---------- schedule plans: every change is reviewed before it is saved ---------- */
type PlanAction = 'insert' | 'reactivate' | 'update' | 'archive' | 'skip'
type PlanItem = { standard: string; group: string; subject_name: string; subject_code: string | null; subject_type: string; action: PlanAction; id?: string; note?: string }
type Plan = { label: string; labelKind: 'Subject' | 'Group' | 'Default set'; intro: string; items: PlanItem[] }
type ScheduleResult = { label: string; labelKind: Plan['labelKind']; standards: string[]; scheduled: number; archived: number; skipped: number; failed: number; status: 'Scheduled' | 'Partially scheduled' | 'Failed'; items: PlanItem[]; keys: string[] }

type Notice = { id: number; tone: 'success' | 'warning' | 'error' | 'info'; message: string; result?: ScheduleResult }

type Summary = { key: string; name: string; code: string; category: string; group: string; kind: SubjectKind; rows: SubjectRow[]; active: SubjectRow[]; status: 'Active' | 'Archived' | 'Partly archived' }
const summaryKey = (name: string, group: string) => norm(name) + '|' + group

const ACTION_LABEL: Record<PlanAction, string> = { insert: 'New', reactivate: 'Restore', update: 'Update', archive: 'Archive', skip: 'Already set' }

export default function SubjectManagement({ schoolId, schoolName = '', academicYear, standards, canManage }: Props) {
  const [allRows, setAllRows] = useState<SubjectRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notices, setNotices] = useState<Notice[]>([])
  const noticeId = useRef(0)

  // dashboard filters
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [standardFilter, setStandardFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active')
  const [focusKeys, setFocusKeys] = useState<string[] | null>(null)

  // dialogs
  const [wizard, setWizard] = useState<null | { editing: Summary | null }>(null)
  const [groupDialog, setGroupDialog] = useState<string | null>(null)
  const [defaultsOpen, setDefaultsOpen] = useState(false)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [viewing, setViewing] = useState<Summary | null>(null)
  const [deleting, setDeleting] = useState<Summary | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [lastResult, setLastResult] = useState<ScheduleResult | null>(null)
  const [printRows, setPrintRows] = useState<{ rows: ExportSubjectRow[]; scope: string } | null>(null)
  const [activeGroup, setActiveGroup] = useState('BIO-MAT')

  const standardOrder = useMemo(() => new Map(standards.map((s, i) => [s.name, i])), [standards])
  const sortStandards = (list: string[]) => [...new Set(list)].sort((a, b) => (standardOrder.get(a) ?? 99) - (standardOrder.get(b) ?? 99) || a.localeCompare(b))
  const groups = useMemo(() => {
    const fromStandards = standards.find(s => s.name === 'Standard 11')?.groups || standards.find(s => s.name === 'Standard 12')?.groups || []
    return ['BIO-MAT', ...fromStandards.filter(g => g.toUpperCase() !== 'BIO-MAT')]
  }, [standards])
  const groupIsSetUp = (group: string) => standards.some(s => isHigher(s.name) && (s.groups || []).includes(group))

  /* ---------- notifications (top of page) ---------- */
  const dismiss = (id: number) => setNotices(list => list.filter(n => n.id !== id))
  const notify = (tone: Notice['tone'], message: string, result?: ScheduleResult) => {
    const id = ++noticeId.current
    // Success and info fade on their own; validation warnings stay a little longer; errors stay until closed.
    setNotices(list => [...list.filter(n => n.message !== message && !(n.result && result)), { id, tone, message, result }].slice(-4))
    if (!result && tone !== 'error') window.setTimeout(() => dismiss(id), tone === 'warning' ? 8000 : 4500)
  }

  /** Validation passed: clear the warnings it raised and open the review. */
  const openPlan = (next: Plan) => { setNotices(list => list.filter(n => n.tone !== 'warning')); setPlan(next) }

  /* ---------- data ---------- */
  const load = async () => {
    setLoading(true)
    const { data, error } = await supabase.from('school_academic_subjects')
      .select('id,academic_year,standard_name,subject_code,subject_name,subject_type,group_name,is_active')
      .eq('school_id', schoolId).order('academic_year').order('standard_name').order('subject_name')
    setLoading(false)
    if (error) { notify('error', 'Could not load subjects: ' + error.message); return }
    setAllRows((data || []) as SubjectRow[])
  }
  useEffect(() => { void load() }, [schoolId])

  const yearRows = useMemo(() => allRows.filter(r => r.academic_year === academicYear), [allRows, academicYear])
  const years = useMemo(() => [...new Set([academicYear, ...allRows.map(r => r.academic_year)])].sort().reverse(), [allRows, academicYear])

  const summarise = (rows: SubjectRow[]): Summary[] => {
    const map = new Map<string, SubjectRow[]>()
    rows.forEach(r => { const k = summaryKey(r.subject_name, r.group_name || ''); map.set(k, [...(map.get(k) || []), r]) })
    return [...map.entries()].map(([key, list]) => {
      const sorted = [...list].sort((a, b) => (standardOrder.get(a.standard_name) ?? 99) - (standardOrder.get(b.standard_name) ?? 99))
      const counts = new Map<string, number>()
      sorted.forEach(r => counts.set(r.subject_type, (counts.get(r.subject_type) || 0) + 1))
      const category = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Core'
      const active = sorted.filter(r => r.is_active)
      const first = active[0] || sorted[0]
      return {
        key, name: first.subject_name, code: sorted.find(r => r.subject_code)?.subject_code || '', category, group: first.group_name || '',
        kind: kindOf({ subject_type: category, group_name: first.group_name || '' }), rows: sorted, active,
        status: active.length === sorted.length ? 'Active' : active.length ? 'Partly archived' : 'Archived',
      } as Summary
    }).sort((a, b) => a.name.localeCompare(b.name) || a.group.localeCompare(b.group))
  }
  const summaries = useMemo(() => summarise(yearRows), [yearRows, standardOrder])

  const visible = useMemo(() => summaries.filter(s => {
    if (focusKeys) return focusKeys.includes(s.key)
    if (statusFilter === 'active' && !s.active.length) return false
    if (statusFilter === 'archived' && s.status === 'Active') return false
    if (categoryFilter && s.category !== categoryFilter) return false
    if (standardFilter && !s.rows.some(r => r.standard_name === standardFilter && (statusFilter !== 'active' || r.is_active))) return false
    const q = norm(search)
    if (q && !norm(s.name).includes(q) && !norm(s.code).includes(q) && !norm(s.group).includes(q)) return false
    return true
  }), [summaries, focusKeys, statusFilter, categoryFilter, standardFilter, search])

  const stats = useMemo(() => ({
    subjects: summaries.filter(s => s.active.length).length,
    standards: new Set(yearRows.filter(r => r.is_active).map(r => r.standard_name)).size,
    groupSubjects: summaries.filter(s => s.group && s.active.length).length,
    archived: summaries.filter(s => !s.active.length).length,
  }), [summaries, yearRows])

  /* ---------- commit a reviewed plan ---------- */
  const commitPlan = async (current: Plan) => {
    setSaving(true)
    const user = await supabase.auth.getUser()
    const now = new Date().toISOString()
    let failed = 0
    const errors: string[] = []
    const inserts = current.items.filter(i => i.action === 'insert')
    if (inserts.length) {
      const { error } = await supabase.from('school_academic_subjects').upsert(inserts.map(i => ({
        school_id: schoolId, academic_year: academicYear, standard_name: i.standard, group_name: i.group, subject_name: i.subject_name,
        subject_code: i.subject_code, subject_type: i.subject_type, is_active: true, created_by: user.data.user?.id || null,
      })), { onConflict: 'school_id,academic_year,standard_name,group_name,subject_name', ignoreDuplicates: true })
      if (error) { failed += inserts.length; errors.push(error.message) }
    }
    const updates = current.items.filter(i => (i.action === 'update' || i.action === 'reactivate') && i.id)
    const updateResults = await Promise.all(updates.map(i => supabase.from('school_academic_subjects')
      .update({ subject_name: i.subject_name, subject_code: i.subject_code, subject_type: i.subject_type, is_active: true, updated_at: now })
      .eq('school_id', schoolId).eq('id', i.id!)))
    updateResults.forEach(r => { if (r.error) { failed += 1; errors.push(r.error.message) } })
    const archiveIds = current.items.filter(i => i.action === 'archive' && i.id).map(i => i.id!)
    if (archiveIds.length) {
      const { error } = await supabase.from('school_academic_subjects').update({ is_active: false, updated_at: now }).eq('school_id', schoolId).in('id', archiveIds)
      if (error) { failed += archiveIds.length; errors.push(error.message) }
    }
    setSaving(false)
    const scheduled = inserts.length + updates.length - failed
    const touched = current.items.filter(i => i.action !== 'archive')
    const result: ScheduleResult = {
      label: current.label, labelKind: current.labelKind,
      standards: sortStandards(touched.map(i => i.standard + (i.group ? ' · ' + i.group : ''))),
      scheduled: Math.max(0, scheduled), archived: failed ? 0 : archiveIds.length, skipped: current.items.filter(i => i.action === 'skip').length, failed,
      status: !failed ? 'Scheduled' : failed < inserts.length + updates.length + archiveIds.length ? 'Partially scheduled' : 'Failed',
      items: touched, keys: [...new Set(current.items.map(i => summaryKey(i.subject_name, i.group)))],
    }
    setPlan(null)
    if (result.status === 'Failed') notify('error', 'Failed to schedule ' + (current.labelKind === 'Group' ? current.label + ' group' : current.label) + '. ' + (errors[0] || ''))
    else {
      setWizard(null); setGroupDialog(null); setDefaultsOpen(false)
      setLastResult(result)
      notify(result.status === 'Scheduled' ? 'success' : 'warning', result.status === 'Scheduled' ? (current.labelKind === 'Group' ? current.label + ' group assigned successfully.' : 'Subjects scheduled successfully.') : 'Some subjects could not be scheduled. ' + (errors[0] || ''), result)
    }
    await load()
  }

  /* ---------- delete / archive ---------- */
  const archiveSummary = async (summary: Summary, permanently: boolean) => {
    const ids = summary.rows.map(r => r.id)
    setSaving(true)
    const { error } = permanently
      ? await supabase.from('school_academic_subjects').delete().eq('school_id', schoolId).in('id', ids)
      : await supabase.from('school_academic_subjects').update({ is_active: false, updated_at: new Date().toISOString() }).eq('school_id', schoolId).in('id', ids)
    setSaving(false)
    if (error) {
      notify('error', permanently ? 'Could not delete ' + summary.name + '. It is probably used in a timetable or exam, so archive it instead. (' + error.message + ')' : 'Could not archive ' + summary.name + ': ' + error.message)
      return
    }
    setDeleting(null)
    notify('success', permanently ? summary.name + ' deleted.' : summary.name + ' archived. You can restore it any time.')
    await load()
  }
  const restoreSummary = (summary: Summary) => openPlan({
    label: summary.name, labelKind: 'Subject', intro: 'Restore this subject in the standards where it was archived.',
    items: summary.rows.filter(r => !r.is_active).map(r => ({ standard: r.standard_name, group: r.group_name || '', subject_name: r.subject_name, subject_code: r.subject_code, subject_type: r.subject_type, action: 'reactivate' as const, id: r.id })),
  })

  /* ---------- export / print ---------- */
  const toExportRows = (rows: SubjectRow[]): ExportSubjectRow[] => rows
    .slice().sort((a, b) => (standardOrder.get(a.standard_name) ?? 99) - (standardOrder.get(b.standard_name) ?? 99) || (a.group_name || '').localeCompare(b.group_name || '') || a.subject_name.localeCompare(b.subject_name))
    .map(r => ({ standard: r.standard_name, group: r.group_name || '', subject: r.subject_name, code: r.subject_code || '', category: r.subject_type, type: kindOf(r), status: r.is_active ? 'Active' : 'Archived' }))
  const printVisible = () => {
    const rows = visible.flatMap(s => statusFilter === 'active' ? s.active : s.rows).filter(r => !standardFilter || r.standard_name === standardFilter)
    if (!rows.length) { notify('warning', 'There is nothing to print. Clear the filters or add subjects first.'); return }
    setPrintRows({ rows: toExportRows(rows), scope: focusKeys ? 'Scheduled subjects' : describeFilters() })
  }
  const describeFilters = () => [standardFilter ? standardFilter : 'All standards', categoryFilter || 'All categories', search ? 'Search "' + search + '"' : ''].filter(Boolean).join(' · ')
  useEffect(() => {
    if (!printRows) return
    const after = () => { document.body.classList.remove('sm-printing'); setPrintRows(null) }
    document.body.classList.add('sm-printing')
    const timer = window.setTimeout(() => window.print(), 60)
    window.addEventListener('afterprint', after)
    return () => { window.clearTimeout(timer); window.removeEventListener('afterprint', after); document.body.classList.remove('sm-printing') }
  }, [printRows])
  const printResult = (result: ScheduleResult) => setPrintRows({
    scope: 'Scheduled: ' + result.label,
    rows: result.items.map(i => ({ standard: i.standard, group: i.group, subject: i.subject_name, code: i.subject_code || '', category: i.subject_type, type: kindOf({ subject_type: i.subject_type, group_name: i.group }), status: 'Active' })),
  })
  const viewSchedule = (result: ScheduleResult) => { setFocusKeys(result.keys); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  return <div className="sm-page">
    <NoticeArea notices={notices} onDismiss={dismiss} onView={viewSchedule} onPrint={printResult} onExport={() => setExportOpen(true)}/>

    <section className="sm-header">
      <div className="sm-header-copy">
        <span className="section-eyebrow">ACADEMIC · {academicYear}</span>
        <h2>Subject Management</h2>
        <p>Create subjects, choose the standards that study them, assign higher-secondary groups and schedule everything in one place.</p>
      </div>
      <div className="sm-header-actions">
        <button type="button" className="secondary-action" onClick={printVisible}><Printer size={15}/> Print</button>
        <button type="button" className="secondary-action" onClick={() => setExportOpen(true)}><Download size={15}/> Download</button>
        {canManage && <button type="button" className="primary-action" onClick={() => setWizard({ editing: null })}><Plus size={15}/> Create Subject</button>}
      </div>
    </section>

    <section className="sm-stats" aria-label="Subject summary">
      <div><b>{stats.subjects}</b><span>Active subjects</span></div>
      <div><b>{stats.standards}<small>/{standards.length}</small></b><span>Standards with subjects</span></div>
      <div><b>{stats.groupSubjects}</b><span>Group-specific subjects</span></div>
      <div><b>{stats.archived}</b><span>Archived</span></div>
    </section>

    <section className="sm-card">
      <div className="sm-card-head">
        <div><b>Subjects</b><span>{loading ? 'Loading subjects…' : visible.length + ' of ' + summaries.length + ' subjects'}</span></div>
        {canManage && <button type="button" className="secondary-action sm-small" onClick={() => setDefaultsOpen(true)}><Sparkles size={14}/> Add default subject set</button>}
      </div>
      <div className="sm-toolbar">
        <label className="sm-search"><Search size={15}/><input value={search} onChange={e => { setSearch(e.target.value); setFocusKeys(null) }} placeholder="Search subject, code or group" aria-label="Search subjects"/></label>
        <label className="sm-filter"><span>Category</span><select value={categoryFilter} onChange={e => { setCategoryFilter(e.target.value); setFocusKeys(null) }}><option value="">All categories</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="sm-filter"><span>Standard</span><select value={standardFilter} onChange={e => { setStandardFilter(e.target.value); setFocusKeys(null) }}><option value="">All standards</option>{standards.map(s => <option key={s.name}>{s.name}</option>)}</select></label>
        <div className="sm-segment" role="group" aria-label="Status">
          {(['active', 'archived', 'all'] as const).map(v => <button type="button" key={v} className={statusFilter === v ? 'on' : ''} onClick={() => { setStatusFilter(v); setFocusKeys(null) }}>{v === 'active' ? 'Active' : v === 'archived' ? 'Archived' : 'All'}</button>)}
        </div>
      </div>
      {focusKeys && <div className="sm-focus-bar"><CalendarCheck size={15}/><span>Showing the subjects you just scheduled.</span><button type="button" onClick={() => setFocusKeys(null)}>Show all subjects</button></div>}
      <div className="sm-table-wrap">
        <table className="sm-table">
          <thead><tr><th>Subject</th><th>Category</th><th>Assigned standards</th><th>Type</th><th>Status</th><th aria-label="Actions"/></tr></thead>
          <tbody>
            {visible.map(s => <tr key={s.key} className={!s.active.length ? 'is-archived' : ''}>
              <td data-label="Subject"><div className="sm-subject-cell"><span className="sm-subject-icon"><BookOpen size={15}/></span><div><b>{s.name}</b><small>{s.code || 'No code'}</small></div></div></td>
              <td data-label="Category"><span className="sm-tag">{s.category}</span></td>
              <td data-label="Standards"><div className="sm-chips">{s.rows.map(r => <span key={r.id} className={'sm-chip' + (r.is_active ? '' : ' off')} title={r.standard_name + (r.is_active ? '' : ' (archived)')}>{shortLabel(r.standard_name)}</span>)}{s.group && <span className="sm-chip group"><Layers size={11}/> {s.group}</span>}</div></td>
              <td data-label="Type"><span className={'sm-kind ' + s.kind.toLowerCase().replace(/[^a-z]+/g, '-')}>{s.kind}</span></td>
              <td data-label="Status"><span className={'sm-status ' + (s.status === 'Active' ? 'ok' : s.status === 'Archived' ? 'off' : 'part')}>{s.status}</span></td>
              <td className="sm-actions">
                <button type="button" className="sm-icon-btn" title="View" aria-label={'View ' + s.name} onClick={() => setViewing(s)}><Eye size={15}/></button>
                {canManage && <button type="button" className="sm-icon-btn" title="Edit" aria-label={'Edit ' + s.name} onClick={() => setWizard({ editing: s })}><Pencil size={15}/></button>}
                {canManage && (s.active.length
                  ? <button type="button" className="sm-icon-btn danger" title="Delete" aria-label={'Delete ' + s.name} onClick={() => isEnglish(s.name) ? notify('warning', 'English is compulsory for every standard and cannot be deleted or archived.') : setDeleting(s)}><Trash2 size={15}/></button>
                  : <button type="button" className="sm-icon-btn" title="Restore" aria-label={'Restore ' + s.name} onClick={() => restoreSummary(s)}><RotateCcw size={15}/></button>)}
              </td>
            </tr>)}
          </tbody>
        </table>
        {!loading && !visible.length && <div className="sm-empty"><BookOpen size={22}/><b>{summaries.length ? 'No subjects match these filters' : 'No subjects yet for ' + academicYear}</b><span>{summaries.length ? 'Clear a filter to see more subjects.' : 'Use Create Subject or Add default subject set to get started.'}</span></div>}
      </div>
    </section>

    <GroupPanel groups={groups} activeGroup={activeGroup} setActiveGroup={setActiveGroup} rows={yearRows} canManage={canManage} groupIsSetUp={groupIsSetUp} onAssign={g => setGroupDialog(g)}/>

    {wizard && <SubjectWizard key={wizard.editing?.key || 'new'} editing={wizard.editing} standards={standards} groups={groups} rows={yearRows} reviewing={!!plan} onClose={() => setWizard(null)} onPlan={openPlan} notify={notify}/>}
    {groupDialog && <GroupDialog group={groupDialog} rows={yearRows} standards={standards} reviewing={!!plan} onClose={() => setGroupDialog(null)} onPlan={openPlan} notify={notify}/>}
    {defaultsOpen && <DefaultsDialog standards={standards} rows={yearRows} reviewing={!!plan} onClose={() => setDefaultsOpen(false)} onPlan={openPlan} notify={notify}/>}
    {plan && <ReviewDialog plan={plan} saving={saving} onBack={() => setPlan(null)} onConfirm={() => void commitPlan(plan)}/>}
    {viewing && <ViewDialog summary={viewing} canManage={canManage} onClose={() => setViewing(null)} onEdit={() => { setWizard({ editing: viewing }); setViewing(null) }} onPrint={() => { setPrintRows({ rows: toExportRows(viewing.active.length ? viewing.active : viewing.rows), scope: 'Subject: ' + viewing.name }); setViewing(null) }}/>}
    {deleting && <DeleteDialog summary={deleting} saving={saving} onClose={() => setDeleting(null)} onArchive={() => void archiveSummary(deleting, false)} onDelete={() => void archiveSummary(deleting, true)}/>}
    {exportOpen && <ExportDialog standards={standards} groups={groups} years={years} academicYear={academicYear} allRows={allRows} lastResult={lastResult} toExportRows={toExportRows}
      onClose={() => setExportOpen(false)}
      onExport={(format, rows, scope, year) => { if (!allowFeature('reports.exports')) return; exportSubjects(format, rows, { schoolName: schoolName || 'School', academicYear: year, scope }, 'subjects-' + year + '-' + scope.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)); setExportOpen(false); notify('success', 'Downloaded ' + rows.length + ' subjects as ' + format.toUpperCase() + '.') }}
      notify={notify}/>}
    {printRows && createPortal(<div className="sm-print-root"><PrintDocument schoolName={schoolName} academicYear={academicYear} scope={printRows.scope} rows={printRows.rows}/></div>, document.body)}
  </div>
}

/* ======================================================================= */

function NoticeArea({ notices, onDismiss, onView, onPrint, onExport }: { notices: Notice[]; onDismiss: (id: number) => void; onView: (r: ScheduleResult) => void; onPrint: (r: ScheduleResult) => void; onExport: () => void }) {
  if (!notices.length) return null
  const icon = (tone: Notice['tone']) => tone === 'success' ? <CheckCircle2 size={17}/> : tone === 'warning' ? <AlertTriangle size={17}/> : tone === 'error' ? <XCircle size={17}/> : <Info size={17}/>
  return <div className="sm-notices" role="region" aria-label="Notifications">
    {notices.map(n => <div key={n.id} className={'sm-notice ' + n.tone} role={n.tone === 'error' ? 'alert' : 'status'}>
      <span className="sm-notice-icon">{icon(n.tone)}</span>
      <div className="sm-notice-body">
        <b>{n.message}</b>
        {n.result && <>
          <dl className="sm-result">
            <div><dt>{n.result.labelKind}</dt><dd>{n.result.label}</dd></div>
            <div><dt>Standards</dt><dd>{n.result.standards.join(', ') || '—'}</dd></div>
            <div><dt>Subjects scheduled</dt><dd>{n.result.scheduled}{n.result.skipped ? ' (' + n.result.skipped + ' already set)' : ''}{n.result.archived ? ' · ' + n.result.archived + ' archived' : ''}</dd></div>
            <div><dt>Status</dt><dd>{n.result.status}</dd></div>
          </dl>
          <div className="sm-notice-actions">
            <button type="button" onClick={() => onView(n.result!)}><CalendarCheck size={13}/> View Schedule</button>
            <button type="button" onClick={onExport}><Download size={13}/> Download</button>
            <button type="button" onClick={() => onPrint(n.result!)}><Printer size={13}/> Print</button>
          </div>
        </>}
      </div>
      <button type="button" className="sm-notice-close" aria-label="Dismiss" onClick={() => onDismiss(n.id)}><X size={15}/></button>
    </div>)}
  </div>
}

function Modal({ title, subtitle, onClose, children, footer, wide, hidden }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; hidden?: boolean }) {
  useEffect(() => { if (hidden) return; const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [onClose, hidden])
  return <div className="sm-backdrop" hidden={hidden} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <div className={'sm-modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
      <header className="sm-modal-head"><div><b>{title}</b>{subtitle && <span>{subtitle}</span>}</div><button type="button" className="sm-icon-btn" aria-label="Close" onClick={onClose}><X size={16}/></button></header>
      <div className="sm-modal-body">{children}</div>
      {footer && <footer className="sm-modal-foot">{footer}</footer>}
    </div>
  </div>
}

function StandardCards({ standards, selected, onChange, isDisabled, label = 'Standards' }: { standards: string[]; selected: string[]; onChange: (next: string[]) => void; isDisabled?: (s: string) => string | false; label?: string }) {
  const enabled = standards.filter(s => !isDisabled?.(s))
  const toggle = (s: string) => onChange(selected.includes(s) ? selected.filter(x => x !== s) : [...selected, s])
  return <div className="sm-standards">
    <div className="sm-standards-bar">
      <span className="sm-count"><b>{selected.length}</b> of {enabled.length} {label.toLowerCase()} selected</span>
      <div><button type="button" className="sm-link" onClick={() => onChange(enabled)}>Select all</button><button type="button" className="sm-link" onClick={() => onChange([])} disabled={!selected.length}>Clear selection</button></div>
    </div>
    <div className="sm-standard-grid">
      {standards.map(s => { const disabled = isDisabled?.(s); const on = selected.includes(s); return <button type="button" key={s} className={'sm-standard-card' + (on ? ' selected' : '')} aria-pressed={on} disabled={!!disabled} title={disabled || s} onClick={() => toggle(s)}>
        <b>{shortLabel(s)}</b>{on && <CheckCircle2 size={13}/>}
      </button> })}
    </div>
  </div>
}

function Segmented<T extends string>({ options, value, onChange, disabled }: { options: { value: T; label?: string; hint?: string }[]; value: T; onChange: (v: T) => void; disabled?: (v: T) => boolean }) {
  return <div className="sm-options" role="radiogroup">
    {options.map(o => <button type="button" role="radio" aria-checked={value === o.value} key={o.value} className={'sm-option' + (value === o.value ? ' on' : '')} disabled={disabled?.(o.value)} onClick={() => onChange(o.value)}>
      <b>{o.label || o.value}</b>{o.hint && <small>{o.hint}</small>}
    </button>)}
  </div>
}

/* ---------- Create / edit subject ---------- */
function SubjectWizard({ editing, standards, groups, rows, reviewing, onClose, onPlan, notify }: { reviewing: boolean; editing: Summary | null; standards: Standard[]; groups: string[]; rows: SubjectRow[]; onClose: () => void; onPlan: (p: Plan) => void; notify: (tone: Notice['tone'], message: string) => void }) {
  const [name, setName] = useState(editing?.name || '')
  const [code, setCode] = useState(editing?.code || '')
  const [category, setCategory] = useState(editing?.category || 'Core')
  const [kind, setKind] = useState<SubjectKind>(editing?.kind || 'Common')
  const [description, setDescription] = useState('')
  const [selected, setSelected] = useState<string[]>(editing ? [...new Set(editing.active.map(r => r.standard_name))] : [])
  const [higherScope, setHigherScope] = useState<'all' | 'groups'>(editing?.group ? 'groups' : 'all')
  const [higherGroups, setHigherGroups] = useState<string[]>(editing?.group ? [editing.group] : [])
  const names = standards.map(s => s.name)
  const higherSelected = selected.filter(isHigher)
  const groupMode = kind === 'Group-specific' || higherScope === 'groups'

  useEffect(() => {
    if (kind === 'Optional') setCategory('Elective')
    if (kind === 'Common') setCategory(c => (c === 'Elective' ? 'Core' : c))
  }, [kind])
  useEffect(() => { if (kind === 'Group-specific') { setSelected(list => list.filter(isHigher)); setHigherScope('groups') } }, [kind])

  const schedule = () => {
    const subjectName = name.trim().replace(/\s+/g, ' ')
    if (!subjectName) { notify('warning', 'Enter a subject name.'); return }
    if (subjectName.length > 80) { notify('warning', 'Subject name must be 80 characters or fewer.'); return }
    if (code && !/^[A-Z0-9][A-Z0-9 /-]{0,19}$/.test(code.trim())) { notify('warning', 'Subject code can use letters, numbers, spaces, / and -, up to 20 characters.'); return }
    if (!selected.length) { notify('warning', 'Please select at least one standard.'); return }
    if (kind === 'Group-specific' && selected.some(s => !isHigher(s))) { notify('warning', 'Group-specific subjects can only be assigned to Standards 11 and 12.'); return }
    if (higherSelected.length && groupMode && !higherGroups.length) { notify('warning', 'Choose at least one group for Standards 11 and 12, or share the subject with all groups.'); return }
    const editingIds = new Set(editing?.rows.map(r => r.id) || [])
    const items: PlanItem[] = []
    const targets = selected.flatMap(s => isHigher(s) && groupMode ? higherGroups.map(g => ({ standard: s, group: g })) : [{ standard: s, group: '' }])
    const base = { subject_name: subjectName, subject_code: code.trim() || null, subject_type: category }
    for (const t of targets) {
      const mine = editing?.rows.find(r => r.standard_name === t.standard && (r.group_name || '') === t.group)
      const clash = rows.find(r => !editingIds.has(r.id) && r.standard_name === t.standard && (r.group_name || '') === t.group && norm(r.subject_name) === norm(subjectName))
      const shared = t.group ? rows.find(r => !editingIds.has(r.id) && r.is_active && r.standard_name === t.standard && !r.group_name && norm(r.subject_name) === norm(subjectName)) : undefined
      if (mine) {
        const changed = mine.subject_name !== subjectName || (mine.subject_code || null) !== base.subject_code || mine.subject_type !== category || !mine.is_active
        items.push({ ...t, ...base, action: changed ? (mine.is_active ? 'update' : 'reactivate') : 'skip', id: mine.id, note: changed ? undefined : 'No change' })
      } else if (clash) {
        items.push(clash.is_active ? { ...t, ...base, action: 'skip', note: 'Already exists in this standard' } : { ...t, ...base, action: 'reactivate', id: clash.id, note: 'Restores the archived subject' })
      } else if (shared) {
        items.push({ ...t, ...base, action: 'skip', note: 'Already shared with all groups' })
      } else items.push({ ...t, ...base, action: 'insert' })
    }
    for (const r of editing?.active || []) {
      if (targets.some(t => t.standard === r.standard_name && t.group === (r.group_name || ''))) continue
      items.push({ standard: r.standard_name, group: r.group_name || '', subject_name: r.subject_name, subject_code: r.subject_code, subject_type: r.subject_type, id: r.id, ...(isEnglish(r.subject_name) ? { action: 'skip' as const, note: 'English stays compulsory' } : { action: 'archive' as const, note: 'Standard was unselected' }) })
    }
    if (!items.some(i => i.action !== 'skip')) { notify('info', editing ? 'Nothing changed.' : subjectName + ' is already scheduled for every selected standard.'); return }
    onPlan({ label: subjectName, labelKind: 'Subject', intro: editing ? 'Review the changes to ' + subjectName + ' before saving.' : 'Review where ' + subjectName + ' will be scheduled.', items })
  }

  return <Modal wide hidden={reviewing} title={editing ? 'Edit subject' : 'Create subject'} subtitle="Enter the details, pick standards, then review and schedule." onClose={onClose}
    footer={<><span className="sm-foot-note">{selected.length ? selected.length + ' standard' + (selected.length > 1 ? 's' : '') + ' selected' : 'No standards selected yet'}</span><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="primary-action" onClick={schedule}><CalendarCheck size={15}/> Schedule</button></>}>
    <section className="sm-step">
      <h3><span>1</span> Subject details</h3>
      <div className="sm-form-grid">
        <label>Subject name<input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Mathematics" autoFocus maxLength={80}/></label>
        <label>Subject code <span className="sm-opt">optional</span><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="e.g. MAT-01" maxLength={20}/></label>
        <label className="full">Description <span className="sm-opt">optional · not saved yet</span><input value={description} onChange={e => setDescription(e.target.value)} placeholder="Short note for your reference" disabled title="The subjects table has no description column yet"/></label>
      </div>
      <div className="sm-field"><span>Subject category</span>
        <Segmented options={CATEGORIES.map(c => ({ value: c as string }))} value={category} onChange={setCategory} disabled={c => (kind === 'Optional' ? c !== 'Elective' : kind === 'Common' ? c === 'Elective' : false)}/>
      </div>
      <div className="sm-field"><span>Subject type</span>
        <Segmented options={KINDS.map(k => ({ value: k.value, hint: k.hint }))} value={kind} onChange={setKind}/>
      </div>
    </section>
    <section className="sm-step">
      <h3><span>2</span> Select standards</h3>
      <StandardCards standards={names} selected={selected} onChange={setSelected} isDisabled={s => kind === 'Group-specific' && !isHigher(s) ? 'Group-specific subjects are for Standards 11 and 12 only' : false}/>
    </section>
    {higherSelected.length > 0 && <section className="sm-step sm-higher">
      <h3><span>3</span> Standards 11 &amp; 12 groups</h3>
      {kind !== 'Group-specific' && <Segmented options={[{ value: 'all' as const, label: 'Share with all groups', hint: 'Every group in ' + higherSelected.map(shortLabel).join(' & ') + ' studies it' }, { value: 'groups' as const, label: 'Only selected groups', hint: 'For example only BIO-MAT' }]} value={higherScope} onChange={setHigherScope}/>}
      {groupMode && <div className="sm-group-pick">
        {groups.map(g => { const on = higherGroups.includes(g); return <button type="button" key={g} className={'sm-group-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setHigherGroups(list => on ? list.filter(x => x !== g) : [...list, g])}><Layers size={13}/> {g}</button> })}
      </div>}
      <p className="sm-hint">To assign a whole group's subject list at once (such as BIO-MAT), use <b>Higher secondary groups</b> on the main page.</p>
    </section>}
  </Modal>
}

/* ---------- Higher secondary groups ---------- */
function GroupPanel({ groups, activeGroup, setActiveGroup, rows, canManage, groupIsSetUp, onAssign }: { groups: string[]; activeGroup: string; setActiveGroup: (g: string) => void; rows: SubjectRow[]; canManage: boolean; groupIsSetUp: (g: string) => boolean; onAssign: (g: string) => void }) {
  const count = (g: string) => new Set(rows.filter(r => r.is_active && r.group_name === g).map(r => norm(r.subject_name))).size
  return <section className="sm-card sm-groups">
    <div className="sm-card-head">
      <div><b>Higher secondary groups · Standards 11 &amp; 12</b><span>Group subjects are managed here, separately from the general standard selection.</span></div>
      {canManage && <button type="button" className="primary-action sm-small" onClick={() => onAssign(activeGroup)}><Layers size={14}/> {count(activeGroup) ? 'Review ' + activeGroup + ' subjects' : 'Assign ' + activeGroup + ' subjects'}</button>}
    </div>
    <div className="sm-group-tabs" role="tablist">
      {groups.map(g => <button type="button" role="tab" aria-selected={g === activeGroup} key={g} className={'sm-group-tab' + (g === activeGroup ? ' on' : '')} onClick={() => setActiveGroup(g)}><b>{g}</b><small>{count(g)} subjects</small></button>)}
    </div>
    {!groupIsSetUp(activeGroup) && <p className="sm-hint warn"><AlertTriangle size={13}/> {activeGroup} has no sections in Academic → Standards yet. Subjects can still be assigned now.</p>}
    <div className="sm-group-columns">
      {HIGHER.map(std => {
        const own = rows.filter(r => r.is_active && r.standard_name === std && r.group_name === activeGroup).sort((a, b) => a.subject_name.localeCompare(b.subject_name))
        const shared = rows.filter(r => r.is_active && r.standard_name === std && !r.group_name).sort((a, b) => a.subject_name.localeCompare(b.subject_name))
        return <div className="sm-group-col" key={std}>
          <div className="sm-group-col-head"><b>{std}</b><span>{own.length + shared.length} subjects</span></div>
          {own.length ? <ol className="sm-group-list">{own.map(r => <li key={r.id}><span>{r.subject_name}</span><small>{r.subject_code || r.subject_type}</small></li>)}</ol> : <div className="sm-group-empty">No {activeGroup} subjects yet.</div>}
          {shared.length > 0 && <div className="sm-shared"><small>Shared with all groups</small><div className="sm-chips">{shared.map(r => <span key={r.id} className="sm-chip soft">{r.subject_name}</span>)}</div></div>}
        </div>
      })}
    </div>
  </section>
}

function GroupDialog({ group, rows, standards, reviewing, onClose, onPlan, notify }: { reviewing: boolean; group: string; rows: SubjectRow[]; standards: Standard[]; onClose: () => void; onPlan: (p: Plan) => void; notify: (tone: Notice['tone'], message: string) => void }) {
  const available = HIGHER.filter(s => standards.some(x => x.name === s))
  const [selected, setSelected] = useState<string[]>(available)
  const existing = rows.filter(r => r.is_active && r.group_name === group && isHigher(r.standard_name))
  const initial = useMemo(() => {
    const map = new Map<string, TemplateSubject>()
    templateFor(group).forEach(t => map.set(norm(t.name), t))
    existing.forEach(r => { if (!map.has(norm(r.subject_name))) map.set(norm(r.subject_name), { name: r.subject_name, category: r.subject_type }) })
    return [...map.values()]
  }, [group])
  const [subjects, setSubjects] = useState<TemplateSubject[]>(initial)
  const [checked, setChecked] = useState<string[]>(initial.map(s => norm(s.name)))
  const [custom, setCustom] = useState('')
  const [customCategory, setCustomCategory] = useState('Core')
  const template = templateFor(group)

  const addCustom = () => {
    const value = custom.trim().replace(/\s+/g, ' ')
    if (!value) return
    if (subjects.some(s => norm(s.name) === norm(value))) { setChecked(c => [...new Set([...c, norm(value)])]); setCustom(''); return }
    setSubjects(list => [...list, { name: value, category: customCategory }]); setChecked(c => [...c, norm(value)]); setCustom('')
  }
  const schedule = () => {
    if (!selected.length) { notify('warning', 'Please select Standard 11, Standard 12 or both.'); return }
    if (!checked.length) { notify('warning', 'Choose at least one subject for the ' + group + ' group.'); return }
    const items: PlanItem[] = []
    for (const std of selected) {
      for (const subject of subjects) {
        const on = checked.includes(norm(subject.name))
        const own = rows.find(r => r.standard_name === std && r.group_name === group && norm(r.subject_name) === norm(subject.name))
        const shared = rows.find(r => r.is_active && r.standard_name === std && !r.group_name && norm(r.subject_name) === norm(subject.name))
        const base = { standard: std, group, subject_name: own?.subject_name || subject.name, subject_code: own?.subject_code || null, subject_type: own?.subject_type || subject.category }
        if (!on) { if (own?.is_active) items.push({ ...base, id: own.id, ...(isEnglish(subject.name) ? { action: 'skip' as const, note: 'English stays compulsory' } : { action: 'archive' as const, note: 'Removed from group' }) }); continue }
        if (own?.is_active) items.push({ ...base, action: 'skip', note: 'Already in ' + group })
        else if (shared) items.push({ ...base, action: 'skip', note: 'Already shared with all groups' })
        else if (own) items.push({ ...base, action: 'reactivate', id: own.id, note: 'Restores the archived subject' })
        else items.push({ ...base, action: 'insert' })
      }
    }
    if (!items.some(i => i.action !== 'skip')) { notify('info', group + ' already has these subjects in ' + selected.join(' and ') + '.'); return }
    onPlan({ label: group, labelKind: 'Group', intro: 'Review the ' + group + ' subjects for ' + selected.join(' and ') + '. Subjects already shared with all groups are not duplicated.', items })
  }
  return <Modal wide hidden={reviewing} title={'Assign ' + group + ' group'} subtitle="Pick the standards and the subjects in this group, then review." onClose={onClose}
    footer={<><span className="sm-foot-note">{checked.length} subjects · {selected.length} standards</span><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="primary-action" onClick={schedule}><CalendarCheck size={15}/> Schedule</button></>}>
    <section className="sm-step">
      <h3><span>1</span> Standards</h3>
      <StandardCards standards={HIGHER} selected={selected} onChange={setSelected} isDisabled={s => available.includes(s) ? false : s + ' is not set up'}/>
    </section>
    <section className="sm-step">
      <h3><span>2</span> {group} subjects</h3>
      {template.length > 0 && <p className="sm-hint">The standard {group} list is pre-selected. Untick a subject to leave it out, or remove it from the group if it is already assigned.</p>}
      <div className="sm-subject-picks">
        {subjects.map((s, i) => { const on = checked.includes(norm(s.name)); return <button type="button" key={s.name} className={'sm-pick' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setChecked(c => on ? c.filter(x => x !== norm(s.name)) : [...c, norm(s.name)])}>
          <span className="sm-pick-n">{i + 1}</span><b>{s.name}</b><small>{s.category}</small>{on ? <CheckCircle2 size={14}/> : <span className="sm-pick-box"/>}
        </button> })}
      </div>
      <div className="sm-add-row">
        <input value={custom} onChange={e => setCustom(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustom() } }} placeholder="Add another subject to this group" aria-label="New group subject"/>
        <select value={customCategory} onChange={e => setCustomCategory(e.target.value)} aria-label="Category">{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
        <button type="button" className="secondary-action" onClick={addCustom}><Plus size={14}/> Add</button>
      </div>
    </section>
  </Modal>
}

/* ---------- Default subject set (kept from the earlier page) ---------- */
function DefaultsDialog({ standards, rows, reviewing, onClose, onPlan, notify }: { reviewing: boolean; standards: Standard[]; rows: SubjectRow[]; onClose: () => void; onPlan: (p: Plan) => void; notify: (tone: Notice['tone'], message: string) => void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [languages, setLanguages] = useState<string[]>([])
  const schedule = () => {
    if (!selected.length) { notify('warning', 'Please select at least one standard.'); return }
    const items: PlanItem[] = selected.flatMap(std => defaultSubjectsFor(std, languages).map(t => {
      const own = rows.find(r => r.standard_name === std && !r.group_name && norm(r.subject_name) === norm(t.name))
      const base = { standard: std, group: '', subject_name: t.name, subject_code: null, subject_type: t.category }
      if (own?.is_active) return { ...base, action: 'skip' as const, note: 'Already exists' }
      if (own) return { ...base, action: 'reactivate' as const, id: own.id, subject_code: own.subject_code, note: 'Restores the archived subject' }
      return { ...base, action: 'insert' as const }
    }))
    if (!items.some(i => i.action !== 'skip')) { notify('info', 'The default subjects already exist in the selected standards.'); return }
    onPlan({ label: 'Default subjects', labelKind: 'Default set', intro: 'Review the default subject set. Existing subjects are kept as they are.', items })
  }
  return <Modal wide hidden={reviewing} title="Add default subject set" subtitle="English is always included. Other languages are optional." onClose={onClose}
    footer={<><span className="sm-foot-note">{selected.length} standards selected</span><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="primary-action" onClick={schedule}><CalendarCheck size={15}/> Schedule</button></>}>
    <section className="sm-step"><h3><span>1</span> Standards</h3><StandardCards standards={standards.map(s => s.name)} selected={selected} onChange={setSelected}/></section>
    <section className="sm-step"><h3><span>2</span> Optional languages</h3>
      <div className="sm-group-pick">{['Tamil', 'Hindi'].map(l => { const on = languages.includes(l); return <button type="button" key={l} className={'sm-group-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setLanguages(list => on ? list.filter(x => x !== l) : [...list, l])}>{l}</button> })}</div>
      <p className="sm-hint">Standards 11 and 12 get only the shared subjects here. Use Higher secondary groups for stream subjects such as BIO-MAT.</p>
    </section>
  </Modal>
}

/* ---------- Review & confirm ---------- */
function ReviewDialog({ plan, saving, onBack, onConfirm }: { plan: Plan; saving: boolean; onBack: () => void; onConfirm: () => void }) {
  const counts = (['insert', 'reactivate', 'update', 'archive', 'skip'] as PlanAction[]).map(a => ({ a, n: plan.items.filter(i => i.action === a).length })).filter(x => x.n)
  const sections = useMemo(() => {
    const map = new Map<string, PlanItem[]>()
    plan.items.forEach(i => { const k = i.standard + (i.group ? ' · ' + i.group : ''); map.set(k, [...(map.get(k) || []), i]) })
    return [...map.entries()]
  }, [plan])
  const changes = plan.items.filter(i => i.action !== 'skip').length
  return <Modal wide title="Review and confirm" subtitle={plan.intro} onClose={saving ? () => undefined : onBack}
    footer={<><span className="sm-foot-note">{changes} change{changes === 1 ? '' : 's'} will be saved</span><button type="button" className="secondary-action" onClick={onBack} disabled={saving}>Back to edit</button><button type="button" className="primary-action" onClick={onConfirm} disabled={saving}>{saving ? 'Scheduling…' : <><CheckCircle2 size={15}/> Confirm schedule</>}</button></>}>
    <div className="sm-review-head">
      <div><small>{plan.labelKind}</small><b>{plan.label}</b></div>
      <div><small>Standards</small><b>{new Set(plan.items.map(i => i.standard)).size}</b></div>
      <div className="sm-review-counts">{counts.map(c => <span key={c.a} className={'sm-act ' + c.a}>{c.n} {ACTION_LABEL[c.a].toLowerCase()}</span>)}</div>
    </div>
    <div className="sm-review-grid">
      {sections.map(([title, items]) => <div className="sm-review-card" key={title}>
        <b>{title}</b>
        <ul>{items.map((i, idx) => <li key={idx} className={i.action === 'skip' ? 'muted' : ''}><span>{i.subject_name}{i.subject_code ? <small> · {i.subject_code}</small> : null}</span><span className={'sm-act ' + i.action} title={i.note}>{ACTION_LABEL[i.action]}</span></li>)}</ul>
      </div>)}
    </div>
    <p className="sm-hint">Nothing is saved until you press Confirm schedule. "Already set" rows are left as they are, so no duplicate subjects are created.</p>
  </Modal>
}

/* ---------- View / delete ---------- */
function ViewDialog({ summary, canManage, onClose, onEdit, onPrint }: { summary: Summary; canManage: boolean; onClose: () => void; onEdit: () => void; onPrint: () => void }) {
  return <Modal title={summary.name} subtitle={(summary.code || 'No code') + ' · ' + summary.category + ' · ' + summary.kind + (summary.group ? ' · ' + summary.group : '')} onClose={onClose}
    footer={<><button type="button" className="secondary-action" onClick={onPrint}><Printer size={15}/> Print</button>{canManage && <button type="button" className="primary-action" onClick={onEdit}><Pencil size={15}/> Edit</button>}</>}>
    <table className="sm-mini-table"><thead><tr><th>Standard</th><th>Group</th><th>Code</th><th>Category</th><th>Status</th></tr></thead>
      <tbody>{summary.rows.map(r => <tr key={r.id}><td>{r.standard_name}</td><td>{r.group_name || 'All groups'}</td><td>{r.subject_code || '—'}</td><td>{r.subject_type}</td><td><span className={'sm-status ' + (r.is_active ? 'ok' : 'off')}>{r.is_active ? 'Active' : 'Archived'}</span></td></tr>)}</tbody>
    </table>
  </Modal>
}

function DeleteDialog({ summary, saving, onClose, onArchive, onDelete }: { summary: Summary; saving: boolean; onClose: () => void; onArchive: () => void; onDelete: () => void }) {
  return <Modal title={'Delete ' + summary.name + '?'} subtitle={'Assigned to ' + summary.active.length + ' standard' + (summary.active.length === 1 ? '' : 's') + (summary.group ? ' in ' + summary.group : '')} onClose={onClose}
    footer={<><button type="button" className="secondary-action" onClick={onClose} disabled={saving}>Cancel</button><button type="button" className="secondary-action sm-danger" onClick={onDelete} disabled={saving}>Delete permanently</button><button type="button" className="primary-action" onClick={onArchive} disabled={saving}>Archive (recommended)</button></>}>
    <p className="sm-hint">Archiving hides the subject from new timetables and exams but keeps past timetable and marks records intact. You can restore it later. Permanent delete only works if the subject is not used anywhere yet.</p>
  </Modal>
}

/* ---------- Export ---------- */
type ExportScope = 'all' | 'standards' | 'groups' | 'scheduled'
function ExportDialog({ standards, groups, years, academicYear, allRows, lastResult, toExportRows, onClose, onExport, notify }: {
  standards: Standard[]; groups: string[]; years: string[]; academicYear: string; allRows: SubjectRow[]; lastResult: ScheduleResult | null
  toExportRows: (rows: SubjectRow[]) => ExportSubjectRow[]; onClose: () => void; onExport: (f: ExportFormat, rows: ExportSubjectRow[], scope: string, year: string) => void; notify: (tone: Notice['tone'], message: string) => void
}) {
  const [scope, setScope] = useState<ExportScope>('all')
  const [year, setYear] = useState(academicYear)
  const [pickedStandards, setPickedStandards] = useState<string[]>([])
  const [pickedGroups, setPickedGroups] = useState<string[]>([])
  const [format, setFormat] = useState<ExportFormat | ''>('')
  const active = allRows.filter(r => r.academic_year === year && r.is_active)
  const build = (): { rows: ExportSubjectRow[]; label: string } => {
    if (scope === 'standards') return { rows: toExportRows(active.filter(r => pickedStandards.includes(r.standard_name))), label: 'Standards: ' + pickedStandards.map(shortLabel).join(', ') }
    if (scope === 'groups') {
      const rows = pickedGroups.flatMap(g => toExportRows(active.filter(r => isHigher(r.standard_name) && (r.group_name === g || !r.group_name))).map(r => ({ ...r, group: g, type: r.group ? r.type : 'Common (all groups)' })))
      return { rows: rows.sort((a, b) => a.standard.localeCompare(b.standard, undefined, { numeric: true }) || a.group.localeCompare(b.group)), label: 'Groups: ' + pickedGroups.join(', ') }
    }
    if (scope === 'scheduled' && lastResult) return { rows: lastResult.items.map(i => ({ standard: i.standard, group: i.group, subject: i.subject_name, code: i.subject_code || '', category: i.subject_type, type: kindOf({ subject_type: i.subject_type, group_name: i.group }), status: 'Active' })), label: 'Scheduled: ' + lastResult.label }
    return { rows: toExportRows(active), label: 'All subjects' }
  }
  const go = () => {
    if (!format) { notify('warning', 'Choose a file format: PDF, DOCX or XLSX.'); return }
    if (scope === 'standards' && !pickedStandards.length) { notify('warning', 'Please select at least one standard to export.'); return }
    if (scope === 'groups' && !pickedGroups.length) { notify('warning', 'Select at least one group to export.'); return }
    const { rows, label } = build()
    if (!rows.length) { notify('warning', 'No active subjects match this export.'); return }
    onExport(format, rows, label, scope === 'scheduled' ? academicYear : year)
  }
  const formats: { value: ExportFormat; label: string; hint: string; icon: ReactNode }[] = [
    { value: 'pdf', label: 'PDF', hint: 'Ready to share or print', icon: <FileText size={20}/> },
    { value: 'docx', label: 'DOCX', hint: 'Edit in Word or Google Docs', icon: <FileText size={20}/> },
    { value: 'xlsx', label: 'XLSX', hint: 'Open in Excel or Sheets', icon: <FileSpreadsheet size={20}/> },
  ]
  return <Modal wide title="Download subjects" subtitle="Choose what to export, then pick a file format." onClose={onClose}
    footer={<><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="primary-action" onClick={go}><Download size={15}/> Download{format ? ' ' + format.toUpperCase() : ''}</button></>}>
    <section className="sm-step">
      <h3><span>1</span> What to export</h3>
      <Segmented options={[{ value: 'all' as ExportScope, label: 'All subjects' }, { value: 'standards' as ExportScope, label: 'Selected standards' }, { value: 'groups' as ExportScope, label: 'Selected groups' }, { value: 'scheduled' as ExportScope, label: 'Scheduled list', hint: lastResult ? lastResult.label : 'Schedule something first' }]} value={scope} onChange={setScope} disabled={v => v === 'scheduled' && !lastResult}/>
      {scope !== 'scheduled' && years.length > 1 && <div className="sm-field"><span>Academic year</span><div className="sm-group-pick">{years.map(y => <button type="button" key={y} className={'sm-group-chip' + (y === year ? ' on' : '')} onClick={() => setYear(y)}>{y}</button>)}</div></div>}
      {scope === 'standards' && <StandardCards standards={standards.map(s => s.name)} selected={pickedStandards} onChange={setPickedStandards}/>}
      {scope === 'groups' && <div className="sm-group-pick">{groups.map(g => { const on = pickedGroups.includes(g); return <button type="button" key={g} className={'sm-group-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setPickedGroups(list => on ? list.filter(x => x !== g) : [...list, g])}><Layers size={13}/> {g}</button> })}</div>}
    </section>
    <section className="sm-step">
      <h3><span>2</span> File format</h3>
      <div className="sm-format-grid">{formats.map(f => <button type="button" key={f.value} className={'sm-format' + (format === f.value ? ' on' : '')} aria-pressed={format === f.value} onClick={() => setFormat(f.value)}>{f.icon}<b>{f.label}</b><small>{f.hint}</small></button>)}</div>
      <p className="sm-hint">Each file lists the school name, academic year, standard, group (where it applies), subject names and codes. Only active subjects are exported.</p>
    </section>
  </Modal>
}

/* ---------- Print document ---------- */
function PrintDocument({ schoolName, academicYear, scope, rows }: { schoolName: string; academicYear: string; scope: string; rows: ExportSubjectRow[] }) {
  return <div className="sm-document">
    <header className="sm-doc-head"><h1>{schoolName || 'School'}</h1><p>Subject list · Academic year {academicYear}</p><small>{scope}</small></header>
    {groupRows(rows).map(section => <section key={section.standard + section.group} className="sm-doc-section">
      <h2>{section.standard}{section.group ? ' · ' + section.group : ''} <small>{section.rows.length} subjects</small></h2>
      <table><thead><tr><th>#</th><th>Subject</th><th>Code</th><th>Category</th><th>Type</th></tr></thead>
        <tbody>{section.rows.map((r, i) => <tr key={i}><td>{i + 1}</td><td>{r.subject}</td><td>{r.code || '—'}</td><td>{r.category}</td><td>{r.type}</td></tr>)}</tbody></table>
    </section>)}
  </div>
}
