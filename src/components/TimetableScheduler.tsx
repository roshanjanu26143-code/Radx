import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, BookOpen, Bot, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Clock3, Info, Layers,
  Lock, PencilLine, RefreshCw, Save, Send, Settings2, Sparkles, UserCheck, UserPlus, Users, UserX, X, XCircle,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  analyseReadiness, buildLlmBrief, DAY_LABELS, DEFAULT_WORKLOAD, eligibleTeachers, rankTeacherCandidates, sectionKey, solveTimetable, subjectsForSection,
  teachingPeriods, validateTimetable,
  type EngineAssignment, type EngineFixedBlock, type EngineInput, type EnginePeriod, type EngineRequirement, type EngineResult,
  type EngineRoom, type EngineRow, type EngineSection, type EngineSubject, type EngineWorkload, type Proposal, type TeacherCandidate,
} from '../utils/timetableEngine'
import FilterPanel, { type FilterField } from '../features/common/FilterPanel'
import type { DocSection } from '../features/documents'
import { classTeacherId, qrCorner, standardQrs } from '../features/academic/standardQr'
import './TimetableScheduler.css'

const TimetableSetup = lazy(() => import('./TimetableSetup'))

type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
type Teacher = { id: string; name: string; range?: string; subject?: string }
type DbRow = EngineRow & { id: string; is_locked: boolean; source: string; generated_run_id: string | null; combined_group_key: string | null; room_label: string | null }
type Run = { id: string; status: string; created_at: string; summary: Record<string, unknown> | null }
type Notice = { id: number; tone: 'success' | 'warning' | 'error' | 'info'; title: string; text?: string }
type Explanation = { summary: string; decisions: string[]; conflicts: { issue: string; suggestion: string }[] }
type Props = { schoolId: string; academicYear: string; standards: Standard[]; teachers: Teacher[]; canManage: boolean; isAdmin?: boolean }
type AssignTarget = { standard_name: string; section_name: string; subject_id: string; subject_name: string }

const ALL_DAYS = [1, 2, 3, 4, 5, 6]
const hhmm = (v?: string) => v?.slice(0, 5) || '—'
const minutes = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + m }
const isHigher = (name: string) => name === 'Standard 11' || name === 'Standard 12'
const groupOf = (standard: Standard | undefined, section: string) =>
  Object.entries(standard?.groupSections || {}).find(([, list]) => list.includes(section))?.[0] || (standard?.groups || []).find(g => section.startsWith(g + '-')) || ''

type EditorProps = {
  section: EngineSection; day: number; periodLabel: string; row?: EngineRow
  subjects: EngineSubject[]; requirements: EngineRequirement[]; assignments: EngineAssignment[]; teachers: Teacher[]
  isBusy: (teacherId: string) => boolean; teacherName: (id: string | null) => string
  onClose: () => void; onApply: (subjectId: string, teacherId: string) => void
}
function CellEditor({ section, day, periodLabel, row, subjects, requirements, assignments, teachers, isBusy, teacherName, onClose, onApply }: EditorProps) {
  const options = subjectsForSection(subjects, section).filter(s => requirements.some(r => r.standard_name === section.standard_name && r.section_name === section.section_name && r.subject_id === s.id))
  const [subjectId, setSubjectId] = useState(row?.subject_id || options[0]?.id || '')
  const subject = options.find(s => s.id === subjectId)
  const eligible = subject ? eligibleTeachers({ assignments, teachers }, section.standard_name, section.section_name, subject.subject_name).ids : []
  const [teacherId, setTeacherId] = useState(row?.teacher_person_id && eligible.includes(row.teacher_person_id) ? row.teacher_person_id : eligible[0] || '')
  useEffect(() => { if (!eligible.includes(teacherId)) setTeacherId(eligible[0] || '') }, [subjectId])
  const key = sectionKey(section.standard_name, section.section_name)
  return <div className="tts-cell-editor" onClick={e => e.stopPropagation()} role="dialog" aria-label="Edit period">
    <div className="tts-cell-editor-head"><b>{DAY_LABELS[day]} · {periodLabel}</b><button type="button" aria-label="Close" onClick={onClose}><X size={13}/></button></div>
    {!options.length && <p className="tts-hint">No subjects with weekly periods are set for {key}.</p>}
    <label>Subject<select value={subjectId} onChange={e => setSubjectId(e.target.value)}>{options.map(s => <option key={s.id} value={s.id}>{s.subject_name}</option>)}</select></label>
    <label>Teacher<select value={teacherId} onChange={e => setTeacherId(e.target.value)}>{eligible.map(id => <option key={id} value={id}>{teacherName(id)}{isBusy(id) ? ' (busy)' : ''}</option>)}</select></label>
    {subject && !eligible.length && <p className="tts-hint">No teacher is allotted for this subject in {key}.</p>}
    {teacherId && isBusy(teacherId) && <p className="tts-hint danger">{teacherName(teacherId)} already teaches another section in this period.</p>}
    <div className="tts-cell-editor-actions">
      {row && <button type="button" className="secondary-action" onClick={() => onApply('', '')}>Clear</button>}
      <button type="button" className="primary-action" disabled={!subjectId || !teacherId} onClick={() => onApply(subjectId, teacherId)}><Check size={13}/> Apply</button>
    </div>
  </div>
}

type AssignProps = {
  target: AssignTarget; schoolId: string; isAdmin: boolean; canManage: boolean; candidates: TeacherCandidate[]; general: string[]; weekly?: number
  onClose: () => void; onSaved: (teacherName: string) => void | Promise<void>
}
/** Teacher Assignment setup, opened from a missing-teacher warning with standard, section and subject preselected. The administrator decides. */
function AssignTeacherDialog({ target, schoolId, isAdmin, canManage, candidates, general, weekly, onClose, onSaved }: AssignProps) {
  const [choice, setChoice] = useState(() => candidates.find(c => c.status === 'eligible')?.id || '')
  const [confirmAlt, setConfirmAlt] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [showBlocked, setShowBlocked] = useState(false)
  const eligible = candidates.filter(c => c.status === 'eligible')
  const alternatives = candidates.filter(c => c.status === 'alternative')
  const blocked = candidates.filter(c => c.status === 'blocked')
  const picked = candidates.find(c => c.id === choice)
  useEffect(() => { setConfirmAlt(false) }, [choice])
  useEffect(() => { const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [onClose])
  const save = async () => {
    if (!picked || picked.status === 'blocked') return
    if (picked.status === 'alternative' && !confirmAlt) { setError('Confirm that you want to assign a teacher whose recorded subject does not match.'); return }
    setSaving(true); setError('')
    const { data: existing, error: findError } = await supabase.from('school_teacher_class_assignments').select('id,is_active').eq('school_id', schoolId).eq('teacher_person_id', picked.id).eq('standard_name', target.standard_name).eq('section_name', target.section_name).eq('subject_name', target.subject_name).maybeSingle()
    if (findError) { setSaving(false); setError(findError.message); return }
    const result = existing
      ? await supabase.from('school_teacher_class_assignments').update({ is_active: true, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', existing.id)
      : await supabase.from('school_teacher_class_assignments').insert({ school_id: schoolId, teacher_person_id: picked.id, standard_name: target.standard_name, section_name: target.section_name, subject_name: target.subject_name })
    setSaving(false)
    if (result.error) { setError(/row-level security|permission/i.test(result.error.message) ? 'Only the school Admin can assign teachers. Ask the Admin to assign this subject.' : result.error.message); return }
    await onSaved(picked.name)
  }
  const row = (c: TeacherCandidate) => <label key={c.id} className={'tts-candidate ' + c.status + (choice === c.id ? ' on' : '')}>
    <input type="radio" name="tts-teacher" disabled={c.status === 'blocked'} checked={choice === c.id} onChange={() => setChoice(c.id)}/>
    <span className="tts-candidate-main"><b>{c.name}</b><code>{c.id}</code>{c.alreadyInSection && <span className="tts-tag">In this section</span>}{general.includes(c.id) && <span className="tts-tag">Class teacher</span>}</span>
    <span className="tts-candidate-meta"><span>{c.committed}/{c.limit} periods{weekly ? ' → ' + c.afterAssign : ''}</span><span>{c.blockedPeriods ? c.blockedPeriods + ' unavailable period(s)' : 'Available all periods'}</span></span>
    {c.reasons.length > 0 && <small>{c.reasons.join(' · ')}</small>}
  </label>
  return <div className="tts-modal-backdrop" onClick={onClose}>
    <div className="tts-modal" role="dialog" aria-modal="true" aria-label="Assign teacher" onClick={e => e.stopPropagation()}>
      <div className="tts-modal-head"><div><span className="section-eyebrow">TEACHER ASSIGNMENT</span><h3>Assign a teacher</h3></div><button type="button" aria-label="Close" onClick={onClose}><X size={16}/></button></div>
      <div className="tts-modal-target">
        <label>Standard<input value={target.standard_name} readOnly/></label>
        <label>Section<input value={target.section_name} readOnly/></label>
        <label>Subject<input value={target.subject_name} readOnly/></label>
        <label>Weekly periods<input value={weekly ?? 'Not set'} readOnly/></label>
      </div>
      {!isAdmin && <p className="tts-hint danger">Only the school Admin can save teacher assignments. You can review the suggestions.</p>}
      <div className="tts-modal-body">
        <h4>Eligible teachers <small>qualified for {target.subject_name}, teach {target.standard_name}, within workload, no clashes</small></h4>
        {eligible.length ? eligible.map(row) : <p className="tts-empty">No teacher meets every rule for {target.subject_name} in {target.standard_name}.{alternatives.length ? ' The alternatives below teach this standard and have free capacity, but their recorded subject is different.' : ' Add a qualified teacher, raise a workload limit, or widen a teaching range.'}</p>}
        {alternatives.length > 0 && <><h4>Alternatives <small>teach this standard with free capacity, recorded subject differs</small></h4>{alternatives.slice(0, 8).map(row)}</>}
        {blocked.length > 0 && <button type="button" className="sm-link" onClick={() => setShowBlocked(v => !v)}>{showBlocked ? 'Hide' : 'Show'} {blocked.length} teacher(s) who cannot take this subject</button>}
        {showBlocked && blocked.slice(0, 30).map(row)}
      </div>
      {picked?.status === 'alternative' && <label className="tts-confirm"><input type="checkbox" checked={confirmAlt} onChange={e => setConfirmAlt(e.target.checked)}/> I confirm {picked.name} should teach {target.subject_name} although their recorded subject is {picked.reasons[0]?.replace('Subject on record is ', '') || 'different'}.</label>}
      {error && <p className="tts-hint danger">{error}</p>}
      <div className="tts-modal-foot"><span>Saved to Teacher Allotment. The timetable warnings update straight away.</span><div><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="primary-action" disabled={!picked || picked.status === 'blocked' || saving || !canManage} onClick={() => void save()}><UserCheck size={14}/> {saving ? 'Saving…' : 'Assign teacher'}</button></div></div>
    </div>
  </div>
}

export default function TimetableScheduler({ schoolId, academicYear, standards, teachers, canManage, isAdmin = false }: Props) {
  const [year, setYear] = useState(academicYear)
  const [years, setYears] = useState<string[]>([academicYear])
  const [periods, setPeriods] = useState<EnginePeriod[]>([])
  const [subjects, setSubjects] = useState<EngineSubject[]>([])
  const [requirements, setRequirements] = useState<EngineRequirement[]>([])
  const [assignments, setAssignments] = useState<EngineAssignment[]>([])
  const [workloads, setWorkloads] = useState<EngineWorkload[]>([])
  const [fixedBlocks, setFixedBlocks] = useState<EngineFixedBlock[]>([])
  const [rooms, setRooms] = useState<EngineRoom[]>([])
  const [dbRows, setDbRows] = useState<DbRow[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [strengths, setStrengths] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [selected, setSelected] = useState<Record<string, string[]>>({})
  const [openStandard, setOpenStandard] = useState('')
  const [days, setDays] = useState<number[]>(ALL_DAYS)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [notices, setNotices] = useState<Notice[]>([])
  const noticeId = useRef(0)

  const [busy, setBusy] = useState<'' | 'generate' | 'save' | 'publish' | 'explain'>('')
  const [assignTarget, setAssignTarget] = useState<AssignTarget | null>(null)
  const [showAllWarnings, setShowAllWarnings] = useState(false)
  const [result, setResult] = useState<EngineResult | null>(null)
  const [aiNotes, setAiNotes] = useState<string[]>([])
  const [aiState, setAiState] = useState<{ used: boolean; model?: string; error?: string } | null>(null)
  const [explanation, setExplanation] = useState<Explanation | null>(null)
  const [workingRows, setWorkingRows] = useState<EngineRow[] | null>(null)
  const [dirty, setDirty] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [editCell, setEditCell] = useState<{ key: string; day: number; period: number } | null>(null)
  const [viewKey, setViewKey] = useState('')
  const [printStandard, setPrintStandard] = useState(''), [printSection, setPrintSection] = useState('')
  const [showSetup, setShowSetup] = useState(false)
  const step1Ref = useRef<HTMLElement>(null)
  const step3Ref = useRef<HTMLElement>(null)

  const notify = useCallback((tone: Notice['tone'], title: string, text?: string) => {
    const id = ++noticeId.current
    setNotices(list => [{ id, tone, title, text }, ...list.filter(n => n.title !== title)].slice(0, 4))
    if (tone === 'success' || tone === 'info') window.setTimeout(() => setNotices(list => list.filter(n => n.id !== id)), 6500)
    return id
  }, [])
  const dismiss = (id: number) => setNotices(list => list.filter(n => n.id !== id))

  const load = useCallback(async () => {
    setLoading(true); setLoadError('')
    const q = await Promise.all([
      supabase.from('school_timetable_periods').select('period_number,period_label,start_time,end_time,is_break,is_active').eq('school_id', schoolId).eq('academic_year', year).order('period_number'),
      supabase.from('school_academic_subjects').select('id,standard_name,subject_name,subject_type,group_name').eq('school_id', schoolId).eq('academic_year', year).eq('is_active', true).order('subject_name'),
      supabase.from('school_subject_period_requirements').select('standard_name,section_name,subject_id,weekly_periods,double_periods,room_type,combined_group_key').eq('school_id', schoolId).eq('academic_year', year).eq('is_active', true),
      supabase.from('school_teacher_class_assignments').select('teacher_person_id,standard_name,section_name,subject_name,is_active').eq('school_id', schoolId).eq('is_active', true),
      supabase.from('school_teacher_workload_limits').select('teacher_person_id,max_daily_periods,max_weekly_periods').eq('school_id', schoolId),
      supabase.from('school_timetable_fixed_blocks').select('standard_name,section_name,day_of_week,period_number,label,teacher_person_id,room_id').eq('school_id', schoolId).eq('academic_year', year),
      supabase.from('school_timetable_rooms').select('id,room_name,room_type,capacity,is_active').eq('school_id', schoolId),
      supabase.from('school_academic_timetable').select('id,standard_name,section_name,day_of_week,period_number,start_time,end_time,subject_id,teacher_person_id,room_id,room_type,room_label,is_double_period,double_group_id,combined_group_key,is_locked,source,generated_run_id').eq('school_id', schoolId).eq('academic_year', year),
      supabase.from('school_timetable_generation_runs').select('id,status,created_at,summary').eq('school_id', schoolId).eq('academic_year', year).order('created_at', { ascending: false }).limit(5),
      supabase.from('school_section_strengths').select('standard_name,section_name,student_count').eq('school_id', schoolId),
      supabase.from('school_academic_subjects').select('academic_year').eq('school_id', schoolId),
    ])
    const failed = q.find(r => r.error)
    if (failed?.error) { setLoadError(failed.error.message); setLoading(false); return }
    setPeriods((q[0].data || []) as EnginePeriod[])
    setSubjects((q[1].data || []) as EngineSubject[])
    setRequirements((q[2].data || []) as EngineRequirement[])
    setAssignments((q[3].data || []) as EngineAssignment[])
    setWorkloads((q[4].data || []) as EngineWorkload[])
    setFixedBlocks((q[5].data || []) as EngineFixedBlock[])
    setRooms((q[6].data || []) as EngineRoom[])
    setDbRows((q[7].data || []) as DbRow[])
    setRuns((q[8].data || []) as Run[])
    const counts: Record<string, number> = {}
    ;(q[9].data || []).forEach((r: { standard_name: string; section_name: string; student_count: number }) => { counts[r.standard_name + '|' + r.section_name] = Number(r.student_count) || 0 })
    setStrengths(counts)
    setYears([...new Set([academicYear, year, ...(q[10].data || []).map((r: { academic_year: string }) => r.academic_year)])].sort().reverse())
    setLoading(false)
  }, [schoolId, year, academicYear])
  useEffect(() => { void load() }, [load])
  useEffect(() => { setResult(null); setWorkingRows(null); setDirty(false); setEditMode(false); setExplanation(null); setAiNotes([]); setAiState(null) }, [year])

  // ----- Selection -----
  const selectedSections: EngineSection[] = useMemo(() => standards.flatMap(std => (selected[std.name] || []).map(section => ({
    standard_name: std.name, section_name: section, group_name: isHigher(std.name) ? groupOf(std, section) : '', student_count: strengths[std.name + '|' + section] || 0,
  }))), [standards, selected, strengths])
  const selectedKeys = useMemo(() => new Set(selectedSections.map(s => sectionKey(s.standard_name, s.section_name))), [selectedSections])
  const toggleSection = (standard: string, section: string) => setSelected(cur => {
    const list = cur[standard] || []
    const next = list.includes(section) ? list.filter(s => s !== section) : [...list, section]
    const copy = { ...cur }; if (next.length) copy[standard] = next; else delete copy[standard]
    return copy
  })
  const toggleStandard = (std: Standard) => {
    if (selected[std.name]?.length) { setSelected(cur => { const c = { ...cur }; delete c[std.name]; return c }); if (openStandard === std.name) setOpenStandard(''); return }
    setSelected(cur => ({ ...cur, [std.name]: [...std.sections] })); setOpenStandard(std.name)
  }
  const selectAllSections = (std: Standard) => setSelected(cur => ({ ...cur, [std.name]: [...std.sections] }))
  const clearSelection = () => { setSelected({}); setOpenStandard('') }
  useEffect(() => { setResult(null); setWorkingRows(null); setDirty(false); setExplanation(null) }, [selectedSections.length])
  useEffect(() => { if (!selectedKeys.has(viewKey)) setViewKey([...selectedKeys][0] || '') }, [selectedKeys, viewKey])

  // ----- Engine input -----
  const savedSelectedRows = useMemo(() => dbRows.filter(r => selectedKeys.has(sectionKey(r.standard_name, r.section_name))), [dbRows, selectedKeys])
  const fixedRows: EngineRow[] = useMemo(() => dbRows.filter(r => r.is_locked || r.source !== 'ai' || !selectedKeys.has(sectionKey(r.standard_name, r.section_name))), [dbRows, selectedKeys])
  const draftRows: EngineRow[] = useMemo(() => savedSelectedRows.filter(r => !r.is_locked && r.source === 'ai'), [savedSelectedRows])
  const input: EngineInput = useMemo(() => ({
    days, periods, sections: selectedSections, subjects, requirements, assignments, teachers, workloads, fixedBlocks, rooms, fixedRows,
  }), [days, periods, selectedSections, subjects, requirements, assignments, teachers, workloads, fixedBlocks, rooms, fixedRows])
  const gaps = useMemo(() => analyseReadiness(input), [input])
  const blocking = gaps.filter(g => g.severity === 'blocking')
  const liveRows = workingRows ?? draftRows
  const lockedSelected = useMemo(() => fixedRows.filter(r => selectedKeys.has(sectionKey(r.standard_name, r.section_name))), [fixedRows, selectedKeys])
  const violations = useMemo(() => (liveRows.length || lockedSelected.length) ? validateTimetable(input, liveRows) : [], [input, liveRows, lockedSelected.length])
  const hard = violations.filter(v => v.severity === 'hard')
  const blockingHard = hard.filter(v => v.rule !== 'Weekly periods')
  const unplacedCount = result?.unplaced.reduce((s, u) => s + u.count, 0) || 0

  // ----- Derived figures -----
  const periodList = useMemo(() => periods.filter(p => p.is_active).sort((a, b) => a.period_number - b.period_number), [periods])
  const teaching = useMemo(() => teachingPeriods(periods), [periods])
  const selectedSubjectIds = new Set(selectedSections.flatMap(s => subjectsForSection(subjects, s).map(x => x.id)))
  const subjectSlots = selectedSections.flatMap(s => subjectsForSection(subjects, s).map(subject => ({ section: s, subject, teachers: eligibleTeachers({ assignments, teachers }, s.standard_name, s.section_name, subject.subject_name).ids })))
  const teacherGaps = gaps.filter(g => g.kind === 'teacher' && g.assign)
  const assignedTeacherIds = new Set(subjectSlots.flatMap(x => x.teachers))
  const loadNow = (id: string) => { let n = 0; for (const a of assignments) { if (!a.is_active || a.teacher_person_id !== id || !a.subject_name) continue; const r = requirements.find(q => q.standard_name === a.standard_name && q.section_name === a.section_name && subjects.some(x => x.id === q.subject_id && x.subject_name.trim().toLowerCase() === a.subject_name!.trim().toLowerCase())); if (r) n += r.weekly_periods } return n }
  const availableTeacherCount = teachers.filter(t => loadNow(t.id) < (workloads.find(w => w.teacher_person_id === t.id) || DEFAULT_WORKLOAD).max_weekly_periods).length
  const availableTeacherIds = new Set(selectedSections.flatMap(s => assignments.filter(a => a.is_active && a.standard_name === s.standard_name && a.section_name === s.section_name).map(a => a.teacher_person_id)))
  const scheduledCount = liveRows.length + lockedSelected.length
  const latestRun = runs[0]
  const conflictCount = blockingHard.length + unplacedCount
  const schedulingState = busy === 'generate' ? { label: 'Scheduling in progress', tone: 'info' }
    : !selectedSections.length ? { label: 'Select sections', tone: 'muted' }
      : teacherGaps.length ? { label: 'Teacher assignment required', tone: 'danger' }
        : scheduledCount && conflictCount ? { label: 'Conflict detected', tone: 'danger' }
          : result && result.complete && !blockingHard.length ? { label: 'Generated successfully', tone: 'success' }
            : blocking.length ? { label: 'Setup required', tone: 'warning' }
              : { label: 'Ready to schedule', tone: 'success' }
  const status = dirty ? { label: 'Unsaved changes', tone: 'warning' }
    : draftRows.length ? { label: 'Draft saved', tone: 'info' }
      : savedSelectedRows.some(r => r.is_locked) ? { label: 'Published', tone: 'success' }
        : latestRun?.status === 'published' ? { label: 'Published', tone: 'success' }
          : { label: 'Not generated', tone: 'muted' }
  const teacherName = (id: string | null) => teachers.find(t => t.id === id)?.name || id || '—'
  const subjectName = (id: string) => subjects.find(s => s.id === id)?.subject_name || 'Subject'
  const roomName = (id: string | null) => rooms.find(r => r.id === id)?.room_name || ''

  const timings = useMemo(() => {
    if (!periodList.length) return null
    const breaks = periodList.filter(p => p.is_break)
    const find = (re: RegExp) => breaks.find(b => re.test(b.period_label))
    const durations = [...new Set(teaching.map(p => minutes(hhmm(p.end_time)) - minutes(hhmm(p.start_time))))]
    const lunch = find(/lunch/i)
    return {
      open: hhmm(periodList[0].start_time), close: hhmm(periodList[periodList.length - 1].end_time),
      duration: durations.length === 1 ? durations[0] + ' min' : durations.join(' / ') + ' min',
      morning: find(/morning|short|tea|recess/i) || breaks.find(b => b !== lunch && (!lunch || b.period_number < lunch.period_number)),
      lunch,
      afternoon: find(/afternoon|evening/i) || breaks.find(b => b !== lunch && lunch && b.period_number > lunch.period_number),
      perDay: teaching.length,
    }
  }, [periodList, teaching])

  // ----- AI + generation -----
  const generate = async () => {
    if (!canManage) { notify('error', 'You do not have permission to generate timetables.'); return }
    if (!selectedSections.length) { notify('warning', 'Select standards and sections first.'); setStep(1); step1Ref.current?.scrollIntoView({ behavior: 'smooth' }); return }
    if (blocking.length) { notify('error', 'Scheduling data is incomplete', blocking.length + ' item(s) must be fixed before generating. See Step 2.'); setStep(2); return }
    if (dirty && !window.confirm('Discard your unsaved timetable changes and generate again?')) return
    setBusy('generate'); setExplanation(null); setAiNotes([])
    const progressId = notify('info', 'Generating timetable', 'The AI assistant is proposing a schedule. The validator then checks every rule.')
    let proposal: Proposal | undefined
    let ai: { used: boolean; model?: string; error?: string } = { used: false }
    const { data, error } = await supabase.functions.invoke('timetable-ai', { body: { action: 'propose', school_id: schoolId, brief: buildLlmBrief(input) } })
    if (error || !data?.success) {
      let message = data?.error || error?.message || 'The AI assistant could not be reached.'
      const ctx = (error as { context?: Response } | null)?.context
      if (ctx && typeof ctx.json === 'function') { try { const body = await ctx.json(); message = body?.error || message } catch { /* keep message */ } }
      ai = { used: false, error: message }
    } else {
      const res = data.result as { notes?: string[]; sections?: { section_key: string; cells: { day: number; period: number; subject_id: string }[] }[] }
      proposal = {}
      for (const s of res.sections || []) {
        if (!selectedKeys.has(s.section_key)) continue
        const cells: Record<string, string> = {}
        for (const c of s.cells || []) if (subjects.some(x => x.id === c.subject_id) && days.includes(c.day)) cells[c.day + '|' + c.period] = c.subject_id
        proposal[s.section_key] = cells
      }
      setAiNotes((res.notes || []).slice(0, 12))
      ai = { used: true, model: data.model }
    }
    await new Promise(r => window.setTimeout(r, 20))
    const solved = solveTimetable({ ...input, proposal })
    dismiss(progressId)
    setAiState(ai); setResult(solved); setWorkingRows(solved.rows); setDirty(true); setEditMode(false); setStep(3)
    const hardCount = solved.violations.filter(v => v.severity === 'hard' && v.rule !== 'Weekly periods').length
    if (solved.complete && !hardCount) notify('success', 'Conflict-free timetable ready', solved.rows.length + ' periods scheduled across ' + selectedSections.length + ' section(s). Review, then save as draft.')
    else notify('warning', 'Timetable generated with issues', (solved.unplaced.reduce((s, u) => s + u.count, 0)) + ' period(s) could not be placed. Each one is listed with its reason.')
    if (!ai.used) notify('warning', 'AI assistant unavailable', ai.error + ' The timetable was built by the rule-based solver alone.')
    setBusy('')
    window.setTimeout(() => step3Ref.current?.scrollIntoView({ behavior: 'smooth' }), 60)
  }

  const explain = async () => {
    setBusy('explain')
    const brief = {
      sections: selectedSections.map(s => sectionKey(s.standard_name, s.section_name)),
      scheduled_periods: liveRows.length,
      unplaced: result?.unplaced || [],
      violations: violations.slice(0, 60),
      ai_notes: aiNotes,
      proposal_kept: result ? result.proposalKept + ' of ' + result.proposalTotal : 'n/a',
      teacher_load: Object.entries(result?.teacherLoad || {}).map(([id, n]) => ({ teacher: teacherName(id), periods: n, limit: (workloads.find(w => w.teacher_person_id === id) || DEFAULT_WORKLOAD).max_weekly_periods })),
      data_gaps: gaps,
    }
    const { data, error } = await supabase.functions.invoke('timetable-ai', { body: { action: 'explain', school_id: schoolId, brief } })
    setBusy('')
    if (error || !data?.success) { notify('error', 'AI explanation unavailable', data?.error || error?.message || 'The AI assistant could not be reached.'); return }
    setExplanation(data.result as Explanation)
  }

  // ----- Save & publish -----
  const save = async () => {
    if (!canManage || !workingRows) return
    if (blockingHard.length) { notify('error', 'Fix conflicts before saving', blockingHard.length + ' rule violation(s) remain. They are listed under Validation.'); return }
    if (!workingRows.length) { notify('warning', 'Nothing to save yet.'); return }
    setBusy('save')
    // The save RPC replaces every unpublished AI draft for the year, so drafts of other sections are sent back unchanged.
    const others = dbRows.filter(r => !r.is_locked && r.source === 'ai' && !selectedKeys.has(sectionKey(r.standard_name, r.section_name)))
    const lessons = [...workingRows, ...others].map(r => ({
      standard_name: r.standard_name, section_name: r.section_name, day_of_week: r.day_of_week, period_number: r.period_number,
      start_time: hhmm(r.start_time), end_time: hhmm(r.end_time), subject_id: r.subject_id, teacher_person_id: r.teacher_person_id || '',
      room_id: r.room_id || '', room_type: r.room_type || 'classroom', is_double_period: r.is_double_period, double_group_id: r.double_group_id || '',
      combined_group_key: (r as Partial<DbRow>).combined_group_key || '', room_label: (r as Partial<DbRow>).room_label || '',
    }))
    const summary = {
      soft_penalty: violations.filter(v => v.severity === 'soft').length, sections: [...selectedKeys], ai_model: aiState?.model || null,
      ai_used: !!aiState?.used, proposal_kept: result?.proposalKept ?? null, proposal_total: result?.proposalTotal ?? null, unplaced: unplacedCount,
    }
    const { error } = await supabase.rpc('save_school_timetable_run', { p_school_id: schoolId, p_academic_year: year, p_lessons: lessons, p_summary: summary })
    setBusy('')
    if (error) { notify('error', 'Timetable could not be saved', error.message); return }
    notify('success', 'Draft timetable saved', workingRows.length + ' periods saved for ' + selectedKeys.size + ' section(s). Publish when every section is complete.')
    setDirty(false); setWorkingRows(null); setResult(null); setEditMode(false)
    await load()
  }
  const publish = async () => {
    const run = runs.find(r => r.status === 'generated')
    if (!run) { notify('warning', 'No saved draft to publish', 'Generate and save a draft first.'); return }
    if (dirty) { notify('warning', 'Save your changes before publishing.'); return }
    if (!window.confirm('Publish the saved draft? Published lessons are locked and become the school timetable.')) return
    setBusy('publish')
    const { error } = await supabase.rpc('publish_school_timetable_run', { p_school_id: schoolId, p_run_id: run.id })
    setBusy('')
    if (error) { notify('error', 'Timetable could not be published', error.message); return }
    notify('success', 'Timetable published', 'Lessons are now locked for ' + year + '.')
    await load()
  }

  // ----- Manual edit -----
  const startManualEdit = () => {
    if (!canManage) { notify('error', 'You do not have permission to edit timetables.'); return }
    if (!selectedSections.length) { notify('warning', 'Select standards and sections first.'); setStep(1); return }
    if (!teaching.length) { notify('error', 'Set the school period grid first.', 'Open Scheduling setup → Time grid.'); setStep(2); return }
    if (!workingRows) setWorkingRows(draftRows.map(r => ({ ...r })))
    setEditMode(true); setStep(3)
    notify('info', 'Manual edit on', 'Click a period to change its subject or teacher. Every change is re-validated instantly.')
    window.setTimeout(() => step3Ref.current?.scrollIntoView({ behavior: 'smooth' }), 60)
  }
  const setCell = (key: string, day: number, period: number, subjectId: string, teacherId: string) => {
    const section = selectedSections.find(s => sectionKey(s.standard_name, s.section_name) === key); if (!section) return
    const p = teaching.find(x => x.period_number === period); if (!p) return
    const req = requirements.find(r => r.standard_name === section.standard_name && r.section_name === section.section_name && r.subject_id === subjectId)
    setWorkingRows(rows => {
      const rest = (rows || []).filter(r => !(sectionKey(r.standard_name, r.section_name) === key && r.day_of_week === day && r.period_number === period))
      if (!subjectId) return rest
      const prev = (rows || []).find(r => sectionKey(r.standard_name, r.section_name) === key && r.day_of_week === day && r.period_number === period)
      return [...rest, {
        standard_name: section.standard_name, section_name: section.section_name, day_of_week: day, period_number: period, start_time: p.start_time, end_time: p.end_time,
        subject_id: subjectId, teacher_person_id: teacherId || null, room_id: prev?.subject_id === subjectId ? prev.room_id : null, room_type: req?.room_type || 'classroom',
        is_double_period: false, double_group_id: null,
      }]
    })
    setDirty(true)
  }

  // ----- Print and download -----
  const everyRow = useMemo(() => [...fixedRows, ...liveRows], [fixedRows, liveRows])
  const printable = useMemo(() => standards.flatMap(std => std.sections.map(section => ({ standard: std.name, section }))).filter(x => everyRow.some(r => r.standard_name === x.standard && r.section_name === x.section)), [standards, everyRow])
  const printFields: FilterField[] = [
    { key: 'standard', label: 'Standard', value: printStandard, onChange: v => { setPrintStandard(v); setPrintSection('') }, options: [{ value: '', label: 'All' }, ...new Set(printable.map(x => x.standard))] },
    { key: 'section', label: 'Section', value: printSection, onChange: setPrintSection, options: [{ value: '', label: 'All' }, ...new Set(printable.filter(x => !printStandard || x.standard === printStandard).map(x => x.section))] },
  ]
  const buildTimetable = async (scope: 'filtered' | 'all') => {
    const list = scope === 'all' ? printable : printable.filter(x => (!printStandard || x.standard === printStandard) && (!printSection || x.section === printSection))
    if (!list.length) return 'There is no timetable for this selection yet.'
    const qrs = await standardQrs(schoolId, [...new Set(list.map(x => x.standard))]), corners = new Map<string, Awaited<ReturnType<typeof qrCorner>>>()
    const sections: DocSection[] = []
    for (const { standard, section } of list) {
      if (!corners.has(standard)) corners.set(standard, await qrCorner(standard, qrs[standard]))
      const rows = everyRow.filter(r => r.standard_name === standard && r.section_name === section), classTeacher = classTeacherId(assignments, standard, section)
      const usedDays = ALL_DAYS.filter(d => days.includes(d) || rows.some(r => r.day_of_week === d))
      sections.push({
        name: standard + ' ' + section, corner: corners.get(standard), blocks: [
          { kind: 'facts', items: [['Standard', standard], ['Section', section], ['Class teacher', classTeacher ? teacherName(classTeacher) : 'Not assigned']] },
          { kind: 'table', grid: true, head: ['Period', ...usedDays.map(d => DAY_LABELS[d])], strong: periodList.flatMap((p, i) => p.is_break ? [i] : []), rows: periodList.map(p => [p.period_label + '\n' + hhmm(p.start_time) + ' - ' + hhmm(p.end_time), ...usedDays.map(d => {
            if (p.is_break) return p.period_label
            const row = rows.find(r => r.day_of_week === d && r.period_number === p.period_number)
            if (row) return subjectName(row.subject_id) + '\n' + teacherName(row.teacher_person_id)
            return fixedBlocks.find(b => b.day_of_week === d && b.period_number === p.period_number && ((!b.standard_name && !b.teacher_person_id && !b.room_id) || (b.standard_name === standard && (!b.section_name || b.section_name === section))))?.label || ''
          })]) },
          ...(dirty && selectedKeys.has(sectionKey(standard, section)) ? [{ kind: 'text' as const, text: 'This sheet includes changes that are not saved yet.', tone: 'note' as const }] : []),
        ],
      })
    }
    return { title: 'Class timetable', academicYear: year, orientation: 'landscape' as const, fileName: list.length === 1 ? 'Timetable ' + list[0].standard + ' ' + list[0].section : 'Timetables ' + year, sections }
  }

  // ----- Grid -----
  const rowsFor = (key: string) => [...lockedSelected, ...liveRows].filter(r => sectionKey(r.standard_name, r.section_name) === key)
  const clashCells = useMemo(() => {
    const out = new Set<string>()
    const all = [...fixedRows, ...liveRows]
    const byTeacher = new Map<string, EngineRow[]>()
    for (const r of all) if (r.teacher_person_id) { const k = r.teacher_person_id + '|' + r.day_of_week + '|' + r.period_number; byTeacher.set(k, [...(byTeacher.get(k) || []), r]) }
    for (const list of byTeacher.values()) if (list.length > 1) list.forEach(r => out.add(sectionKey(r.standard_name, r.section_name) + '|' + r.day_of_week + '|' + r.period_number))
    return out
  }, [fixedRows, liveRows])
  const grid = (key: string) => {
    const rows = rowsFor(key)
    const [standard, section] = key.split(' · ')
    return <div className="tts-grid-wrap" key={key}>
      <div className="tts-grid-scroll">
        <table className="tts-grid">
          <thead><tr><th>Period</th>{days.map(d => <th key={d}>{DAY_LABELS[d]}</th>)}</tr></thead>
          <tbody>{periodList.map(p => <tr key={p.period_number} className={p.is_break ? 'tts-break' : ''}>
            <th><b>{p.period_label}</b><small>{hhmm(p.start_time)}–{hhmm(p.end_time)}</small></th>
            {p.is_break ? <td colSpan={days.length}>{p.period_label}</td> : days.map(d => {
              const row = rows.find(r => r.day_of_week === d && r.period_number === p.period_number)
              const locked = !!row && lockedSelected.includes(row)
              const block = fixedBlocks.find(b => b.day_of_week === d && b.period_number === p.period_number && ((!b.standard_name && !b.teacher_person_id && !b.room_id) || (b.standard_name === standard && (!b.section_name || b.section_name === section))))
              const clash = clashCells.has(key + '|' + d + '|' + p.period_number)
              const editing = editCell?.key === key && editCell.day === d && editCell.period === p.period_number
              const editable = editMode && !locked && !block
              return <td key={d} className={[row ? 'filled' : 'empty', clash ? 'clash' : '', locked ? 'locked' : '', editable ? 'editable' : '', editing ? 'editing' : ''].join(' ')}
                onClick={() => { if (editable && !editing) setEditCell({ key, day: d, period: p.period_number }) }}>
                {block && !row ? <span className="tts-block">{block.label}</span>
                  : row ? <><b>{subjectName(row.subject_id)}{locked && <Lock size={10}/>}</b><small>{teacherName(row.teacher_person_id)}</small>{row.room_id && <em>{roomName(row.room_id)}</em>}</>
                    : <span className="tts-free">{editable ? '+ Add' : 'Free'}</span>}
                {editing && <CellEditor section={selectedSections.find(x => sectionKey(x.standard_name, x.section_name) === key)!} day={d} periodLabel={p.period_label} row={row} subjects={subjects} requirements={requirements} assignments={assignments} teachers={teachers} teacherName={teacherName}
                  isBusy={id => [...fixedRows, ...liveRows].some(r => r.teacher_person_id === id && r.day_of_week === d && r.period_number === p.period_number && sectionKey(r.standard_name, r.section_name) !== key)}
                  onClose={() => setEditCell(null)} onApply={(s, t) => { setCell(key, d, p.period_number, s, t); setEditCell(null) }} />}
              </td>
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
  }

  // ----- Render -----
  if (showSetup) return <Suspense fallback={<section className="workspace-panel"><p>Loading scheduling setup…</p></section>}>
    <div className="tts-setup-bar"><button type="button" className="secondary-action" onClick={() => { setShowSetup(false); void load() }}><ChevronRight size={14} style={{ transform: 'rotate(180deg)' }}/> Back to timetable</button><span>Scheduling setup · {year}</span></div>
    <TimetableSetup schoolId={schoolId} academicYear={year} standards={standards} teachers={teachers} notify={m => notify(/could not|failed|error|cannot/i.test(m) ? 'error' : 'success', m)} canManage={canManage} onClose={() => { setShowSetup(false); void load() }} />
  </Suspense>

  const stats = [
    { label: 'Total subjects', value: subjectSlots.length, hint: selectedSections.length + ' section(s) · ' + selectedSubjectIds.size + ' subjects', icon: BookOpen },
    { label: 'Assigned teachers', value: assignedTeacherIds.size, hint: subjectSlots.filter(x => x.teachers.length).length + ' subjects covered', icon: UserCheck },
    { label: 'Missing teacher assignments', value: teacherGaps.length, icon: UserX, tone: teacherGaps.length ? 'danger' : '' },
    { label: 'Available teachers', value: availableTeacherCount, hint: 'under weekly limit', icon: Users },
    { label: 'Scheduled periods', value: scheduledCount, icon: CalendarDays },
    { label: 'Scheduling conflicts', value: scheduledCount ? conflictCount : '—', icon: AlertTriangle, tone: scheduledCount && conflictCount ? 'danger' : '' },
  ]

  return <div className="tts-page">
    <div className="tts-notices no-print" aria-live="polite">
      {notices.map(n => <div key={n.id} className={'tts-notice ' + n.tone} role={n.tone === 'error' ? 'alert' : 'status'}>
        <span className="tts-notice-icon">{n.tone === 'success' ? <CheckCircle2 size={16}/> : n.tone === 'error' ? <XCircle size={16}/> : n.tone === 'warning' ? <AlertTriangle size={16}/> : <Info size={16}/>}</span>
        <div><b>{n.title}</b>{n.text && <p>{n.text}</p>}</div>
        <button type="button" aria-label="Dismiss" onClick={() => dismiss(n.id)}><X size={14}/></button>
      </div>)}
    </div>

    {teacherGaps.length > 0 && <section className="tts-warnings no-print" role="alert">
      <div className="tts-warnings-head"><AlertTriangle size={16}/><div><b>Warning · Teacher assignment missing ({teacherGaps.length})</b><span>Timetable generation is blocked until each subject has a teacher. The scheduler never picks a teacher by itself.</span></div>{teacherGaps.length > 4 && <button type="button" className="sm-link" onClick={() => setShowAllWarnings(v => !v)}>{showAllWarnings ? 'Show fewer' : 'Show all'}</button>}</div>
      <ul>{(showAllWarnings ? teacherGaps : teacherGaps.slice(0, 4)).map(g => <li key={g.scope + g.assign!.subject_id}>
        <button type="button" className="tts-warning-row" onClick={() => setAssignTarget(g.assign!)}>
          <span><b>{g.assign!.standard_name} · Section {g.assign!.section_name}</b><small>Subject: {g.assign!.subject_name} · Assigned teacher: <em>Not assigned</em></small></span>
          <span className="tts-warning-action"><UserPlus size={13}/> Assign teacher</span>
        </button>
      </li>)}</ul>
    </section>}

    <header className="tts-header no-print">
      <div className="tts-header-copy">
        <span className="section-eyebrow">ACADEMIC · TIMETABLE</span>
        <h2>Timetable Management</h2>
        <p>Select standards and sections, check the scheduling data the app already holds, and let the AI assistant propose a timetable. A rule checker verifies every lesson before it is saved.</p>
      </div>
      <div className="tts-header-controls">
        <label className="tts-year">Academic year<select value={year} onChange={e => { if (dirty && !window.confirm('Discard unsaved changes?')) return; setYear(e.target.value) }}>{years.map(y => <option key={y}>{y}</option>)}</select></label>
        <span className={'tts-status ' + schedulingState.tone} title="Scheduling status"><i/>{schedulingState.label}</span>
        <span className={'tts-status ' + status.tone} title="Saved timetable status"><i/>{status.label}</span>
      </div>
      <div className="tts-header-actions">
        <button type="button" className="secondary-action" onClick={() => { setStep(1); step1Ref.current?.scrollIntoView({ behavior: 'smooth' }) }}><Layers size={14}/> Select standards</button>
        <button type="button" className="primary-action" disabled={busy !== '' || !canManage} onClick={() => void generate()}>{busy === 'generate' ? <RefreshCw size={14} className="tts-spin"/> : <Sparkles size={14}/>} {busy === 'generate' ? 'Generating…' : 'AI generate timetable'}</button>
        <button type="button" className="secondary-action" disabled={!canManage} onClick={startManualEdit}><PencilLine size={14}/> Manual edit</button>
        <FilterPanel schoolId={schoolId} fields={printFields} documents={[{ id: 'timetable', label: 'Class timetable', build: buildTimetable }]}/>
      </div>
    </header>

    <section className="tts-stats no-print">{stats.map(s => <div key={s.label} className={s.tone || ''} title={s.hint}><s.icon size={15}/><b>{s.value}</b><span>{s.label}</span></div>)}</section>

    {loadError && <div className="tts-inline error no-print"><XCircle size={15}/> Could not load timetable data: {loadError} <button type="button" className="sm-link" onClick={() => void load()}>Retry</button></div>}

    <nav className="tts-steps no-print" aria-label="Timetable steps">
      {([[1, 'Select standards & sections'], [2, 'Check scheduling data'], [3, 'Generate & review']] as const).map(([n, label]) => <button key={n} type="button" className={step === n ? 'on' : ''} onClick={() => setStep(n)}><b>{String(n).padStart(2, '0')}</b>{label}{n === 2 && selectedSections.length > 0 && <em className={blocking.length ? 'bad' : 'ok'}>{blocking.length ? blocking.length + ' to fix' : 'Ready'}</em>}</button>)}
    </nav>

    {step === 1 && <section ref={step1Ref} className="tts-card no-print">
      <div className="tts-card-head"><div><b>Step 1 · Select standards and sections</b><span>Pick one or more standards. Each opens its sections so you can include all or just some.</span></div><div className="tts-inline-actions"><button type="button" className="sm-link" onClick={() => setSelected(Object.fromEntries(standards.filter(s => s.sections.length).map(s => [s.name, [...s.sections]])))}>Select all</button><button type="button" className="sm-link" disabled={!selectedSections.length} onClick={clearSelection}>Clear selection</button></div></div>
      {loading ? <p className="tts-muted">Loading standards…</p> : !standards.length ? <p className="tts-muted">No standards exist yet. Create them on the Standards page.</p> : <>
        <div className="tts-standard-grid">{standards.map(std => {
          const picked = selected[std.name] || []
          const students = std.sections.reduce((sum, s) => sum + (strengths[std.name + '|' + s] || 0), 0)
          return <button type="button" key={std.name} className={'tts-standard' + (picked.length ? ' on' : '') + (openStandard === std.name ? ' open' : '')} onClick={() => { if (!picked.length) toggleStandard(std); else setOpenStandard(openStandard === std.name ? '' : std.name) }} disabled={!std.sections.length}>
            <span className="tts-check">{picked.length ? <Check size={11}/> : null}</span>
            <b>{std.name}</b>
            <small>{std.sections.length} section{std.sections.length === 1 ? '' : 's'} · {students} students</small>
            {picked.length > 0 && <em>{picked.length}/{std.sections.length} selected</em>}
          </button>
        })}</div>
        {openStandard && (() => {
          const std = standards.find(s => s.name === openStandard)!
          const picked = selected[std.name] || []
          return <div className="tts-section-panel">
            <div className="tts-section-panel-head"><b>{std.name} · sections</b><div className="tts-inline-actions"><button type="button" className="sm-link" onClick={() => selectAllSections(std)}>Select all sections</button><button type="button" className="sm-link" onClick={() => toggleStandard(std)}>Remove standard</button><button type="button" className="sm-link" onClick={() => setOpenStandard('')}>Done</button></div></div>
            <div className="tts-section-grid">{std.sections.map(section => {
              const group = isHigher(std.name) ? groupOf(std, section) : ''
              const subs = subjectsForSection(subjects, { standard_name: std.name, section_name: section, group_name: group, student_count: 0 })
              const teacherIds = [...new Set(assignments.filter(a => a.is_active && a.standard_name === std.name && a.section_name === section).map(a => a.teacher_person_id))]
              const on = picked.includes(section)
              return <div key={section} className={'tts-section' + (on ? ' on' : '')}>
                <label><input type="checkbox" checked={on} onChange={() => toggleSection(std.name, section)}/><b>{section}</b>{group && <span className="tts-tag">{group}</span>}</label>
                <small><Users size={11}/> {strengths[std.name + '|' + section] ?? 0} students enrolled</small>
                <details><summary>{subs.length} subjects · {teacherIds.length} teachers</summary>
                  <p><b>Subjects:</b> {subs.map(s => s.subject_name).join(', ') || 'None yet'}</p>
                  <p><b>Teachers:</b> {teacherIds.map(id => teacherName(id)).join(', ') || 'None allotted'}</p>
                </details>
              </div>
            })}</div>
          </div>
        })()}
        <div className="tts-summary">
          <b>Selection summary</b>
          {selectedSections.length ? <div className="tts-chips">{Object.entries(selected).map(([std, secs]) => <span key={std} className="tts-chip">{std}: {secs.join(', ')}<button type="button" aria-label={'Remove ' + std} onClick={() => setSelected(cur => { const c = { ...cur }; delete c[std]; return c })}><X size={11}/></button></span>)}</div> : <span className="tts-muted">Nothing selected yet.</span>}
          <div className="tts-summary-foot"><span>{selectedSections.length} section(s) · {selectedSections.reduce((s, x) => s + x.student_count, 0)} students · {selectedSubjectIds.size} subjects</span><button type="button" className="primary-action" disabled={!selectedSections.length} onClick={() => setStep(2)}>Continue to scheduling data <ChevronRight size={14}/></button></div>
        </div>
      </>}
    </section>}

    {step === 2 && <section className="tts-card no-print">
      <div className="tts-card-head"><div><b>Step 2 · Scheduling data loaded from the app</b><span>Nothing here needs re-typing. If something is missing, it is listed below with where to fix it.</span></div><div className="tts-inline-actions">{canManage && <button type="button" className="secondary-action sm-small" onClick={() => setShowSetup(true)}><Settings2 size={13}/> Scheduling setup</button>}<button type="button" className="secondary-action sm-small" onClick={() => void load()}><RefreshCw size={13}/> Reload</button></div></div>
      {!selectedSections.length ? <p className="tts-muted">Select at least one section in Step 1.</p> : <>
        <div className={'tts-readiness ' + (blocking.length ? 'bad' : 'ok')}>
          {blocking.length ? <><AlertTriangle size={16}/><div><b>{blocking.length} item(s) must be fixed before generating</b><span>The AI will not guess missing quotas, teachers or timings.</span></div></> : <><CheckCircle2 size={16}/><div><b>All required data is present</b><span>You can generate the timetable.</span></div></>}
        </div>
        {gaps.length > 0 && <ul className="tts-gaps">{gaps.map((g, i) => <li key={i} className={g.severity}><span>{g.severity === 'blocking' ? <XCircle size={13}/> : <AlertTriangle size={13}/>}</span><div><b>{g.scope}</b><p>{g.message}</p><small>{g.fix}</small></div>{g.assign && <button type="button" className="secondary-action sm-small" onClick={() => setAssignTarget(g.assign!)}><UserPlus size={13}/> Assign teacher</button>}</li>)}</ul>}

        <div className="tts-data-grid">
          <div className="tts-data-card">
            <h4><Clock3 size={14}/> School settings</h4>
            {timings ? <dl>
              <dt>Working days</dt><dd className="tts-days">{ALL_DAYS.map(d => <button type="button" key={d} className={days.includes(d) ? 'on' : ''} onClick={() => setDays(cur => cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d].sort())}>{DAY_LABELS[d].slice(0, 3)}</button>)}</dd>
              <dt>Opening – closing</dt><dd>{timings.open} – {timings.close}</dd>
              <dt>Period duration</dt><dd>{timings.duration}</dd>
              <dt>Periods per day</dt><dd>{timings.perDay}</dd>
              <dt>Morning break</dt><dd>{timings.morning ? hhmm(timings.morning.start_time) + '–' + hhmm(timings.morning.end_time) : 'None in grid'}</dd>
              <dt>Lunch break</dt><dd>{timings.lunch ? hhmm(timings.lunch.start_time) + '–' + hhmm(timings.lunch.end_time) : 'None in grid'}</dd>
              <dt>Afternoon break</dt><dd>{timings.afternoon ? hhmm(timings.afternoon.start_time) + '–' + hhmm(timings.afternoon.end_time) : 'None in grid'}</dd>
            </dl> : <p className="tts-muted">No period grid for {year}.</p>}
            <p className="tts-hint">Working days are not stored in the app yet; Monday–Saturday is the school default. Untick a day to leave it out of this timetable.</p>
          </div>
          <div className="tts-data-card wide">
            <h4><BookOpen size={14}/> Subjects and weekly periods</h4>
            <div className="tts-table-wrap"><table className="tts-table">
              <thead><tr><th>Section</th><th>Subject</th><th>Category</th><th>Group</th><th>Weekly</th><th>Teacher(s)</th></tr></thead>
              <tbody>{selectedSections.flatMap(section => subjectsForSection(subjects, section).map(subject => {
                const req = requirements.find(r => r.standard_name === section.standard_name && r.section_name === section.section_name && r.subject_id === subject.id)
                const t = eligibleTeachers({ assignments, teachers }, section.standard_name, section.section_name, subject.subject_name)
                return <tr key={section.standard_name + section.section_name + subject.id}>
                  <td>{sectionKey(section.standard_name, section.section_name)}</td><td>{subject.subject_name}</td><td>{subject.subject_type}</td><td>{subject.group_name || 'Common'}</td>
                  <td>{req ? <b>{req.weekly_periods}{req.double_periods ? ' (' + req.double_periods + '×2)' : ''}</b> : <span className="tts-missing">Not set</span>}</td>
                  <td>{t.ids.length ? t.ids.map(id => teacherName(id)).join(', ') : <button type="button" className="tts-assign-link" onClick={() => setAssignTarget({ standard_name: section.standard_name, section_name: section.section_name, subject_id: subject.id, subject_name: subject.subject_name })}><UserPlus size={12}/> Not assigned · Assign</button>}{req?.combined_group_key && <span className="tts-tag">Combined</span>}</td>
                </tr>
              }))}</tbody>
            </table></div>
            <p className="tts-hint">Only teachers assigned to the subject are scheduled. A class-teacher allotment without a subject is shown as a suggestion in Assign teacher, never used automatically.</p>
          </div>
          <div className="tts-data-card wide">
            <h4><Users size={14}/> Teachers</h4>
            <div className="tts-table-wrap"><table className="tts-table">
              <thead><tr><th>Teacher ID</th><th>Name</th><th>Assigned subjects</th><th>Assigned standards</th><th>Availability</th><th>Max workload</th></tr></thead>
              <tbody>{[...availableTeacherIds].map(id => {
                const rows = assignments.filter(a => a.is_active && a.teacher_person_id === id)
                const lim = workloads.find(w => w.teacher_person_id === id)
                const blocks = fixedBlocks.filter(b => b.teacher_person_id === id).length
                return <tr key={id}><td><code>{id}</code></td><td>{teacherName(id)}</td><td>{[...new Set(rows.map(r => r.subject_name || 'All subjects'))].join(', ')}</td><td>{[...new Set(rows.map(r => r.standard_name + ' ' + r.section_name))].join(', ')}</td><td>{blocks ? blocks + ' blocked period(s)' : 'No record'}</td><td>{(lim || DEFAULT_WORKLOAD).max_daily_periods}/day · {(lim || DEFAULT_WORKLOAD).max_weekly_periods}/week{lim ? '' : ' (default)'}</td></tr>
              })}{!availableTeacherIds.size && <tr><td colSpan={6} className="tts-muted">No teachers are allotted to the selected sections.</td></tr>}</tbody>
            </table></div>
          </div>
        </div>
        <div className="tts-summary-foot"><span>{blocking.length ? 'Fix the items above, then reload.' : 'Data is complete.'}</span><button type="button" className="primary-action" disabled={!!blocking.length || busy !== '' || !canManage} onClick={() => void generate()}><Sparkles size={14}/> AI generate timetable</button></div>
      </>}
    </section>}

    {step === 3 && <section ref={step3Ref} className="tts-card no-print">
      <div className="tts-card-head"><div><b>Step 3 · AI timetable generation and review</b><span>The AI proposes, the rule checker decides. Save as a draft, then publish when every section is complete.</span></div>
        <div className="tts-inline-actions">
          {canManage && <button type="button" className={'secondary-action sm-small' + (editMode ? ' on' : '')} onClick={() => editMode ? setEditMode(false) : startManualEdit()}><PencilLine size={13}/> {editMode ? 'Stop editing' : 'Manual edit'}</button>}
          {canManage && <button type="button" className="primary-action sm-small" disabled={!dirty || busy !== ''} onClick={() => void save()}><Save size={13}/> {busy === 'save' ? 'Saving…' : 'Save draft'}</button>}
          {canManage && <button type="button" className="secondary-action sm-small" disabled={dirty || busy !== '' || !runs.some(r => r.status === 'generated')} onClick={() => void publish()}><Send size={13}/> {busy === 'publish' ? 'Publishing…' : 'Publish'}</button>}
        </div>
      </div>
      {!selectedSections.length ? <p className="tts-muted">Select sections in Step 1 first.</p> : <>
        {aiState && <div className={'tts-ai ' + (aiState.used ? 'on' : 'off')}>
          <Bot size={16}/>
          <div>
            <b>{aiState.used ? 'AI scheduling assistant' : 'Rule-based solver only'}</b>
            <span>{aiState.used ? 'Proposal from ' + (aiState.model || 'Claude') + '. ' + (result?.proposalTotal ? result.proposalKept + ' of ' + result.proposalTotal + ' proposed periods kept after rule checks.' : '') : aiState.error}</span>
            {aiNotes.length > 0 && <ul>{aiNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          </div>
          {(liveRows.length > 0 || (result?.unplaced.length ?? 0) > 0) && <button type="button" className="secondary-action sm-small" disabled={busy !== ''} onClick={() => void explain()}>{busy === 'explain' ? 'Asking…' : 'Explain decisions'}</button>}
        </div>}
        {explanation && <div className="tts-explain"><b>AI explanation</b><p>{explanation.summary}</p>{explanation.decisions.length > 0 && <ul>{explanation.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>}{explanation.conflicts.length > 0 && <><b>Conflicts and fixes</b><ul>{explanation.conflicts.map((c, i) => <li key={i}><b>{c.issue}</b> {c.suggestion}</li>)}</ul></>}</div>}

        <div className="tts-validation">
          <div className={'tts-readiness ' + (blockingHard.length || unplacedCount ? 'bad' : scheduledCount ? 'ok' : '')}>
            {!scheduledCount ? <><Info size={16}/><div><b>No timetable yet for the selected sections</b><span>Use AI generate, or Manual edit to build one by hand.</span></div></>
              : blockingHard.length || unplacedCount ? <><AlertTriangle size={16}/><div><b>{blockingHard.length} rule violation(s) · {unplacedCount} unplaced period(s)</b><span>Nothing is ignored silently. Fix these before saving or publishing.</span></div></>
                : <><CheckCircle2 size={16}/><div><b>Validated: no clashes, eligibility, workload or timing violations</b><span>{violations.filter(v => v.rule === 'Weekly periods').length ? 'Some weekly quotas are not yet met.' : 'Every weekly quota is met.'} {violations.filter(v => v.severity === 'soft').length} preference note(s).</span></div></>}
          </div>
          {(result?.unplaced.length ?? 0) > 0 && <ul className="tts-gaps">{result!.unplaced.map((u, i) => <li key={i} className="blocking"><span><XCircle size={13}/></span><div><b>{u.sectionKey} · {u.subject_name}</b><p>{u.count} period(s) not placed. {u.reason}</p></div></li>)}</ul>}
          {violations.length > 0 && <details className="tts-violations" open={hard.length > 0 && hard.length < 8}><summary>Validation details ({hard.length} rule, {violations.length - hard.length} preference)</summary><ul>{violations.slice(0, 80).map((v, i) => <li key={i} className={v.severity}><b>{v.rule}</b> {v.message}</li>)}</ul></details>}
        </div>

        {editMode && <p className="tts-edit-hint"><PencilLine size={13}/> Manual edit is on. Click a period to change it. Locked (published) periods and fixed events cannot be edited here.</p>}
        <div className="tts-section-tabs">{[...selectedKeys].map(k => <button type="button" key={k} className={viewKey === k ? 'on' : ''} onClick={() => setViewKey(k)}>{k}<small>{rowsFor(k).length}</small></button>)}</div>
        {viewKey && (teaching.length ? grid(viewKey) : <p className="tts-muted">No period grid for {year}. Open Scheduling setup to add one.</p>)}
      </>}
    </section>}

    {assignTarget && <AssignTeacherDialog
      target={assignTarget} schoolId={schoolId} isAdmin={isAdmin} canManage={canManage}
      candidates={rankTeacherCandidates(input, teachers, assignTarget)}
      general={eligibleTeachers({ assignments, teachers }, assignTarget.standard_name, assignTarget.section_name, assignTarget.subject_name).general}
      weekly={requirements.find(r => r.standard_name === assignTarget.standard_name && r.section_name === assignTarget.section_name && r.subject_id === assignTarget.subject_id)?.weekly_periods}
      onClose={() => setAssignTarget(null)}
      onSaved={async name => { const t = assignTarget; setAssignTarget(null); await load(); notify('success', 'Teacher assigned', name + ' now teaches ' + t.subject_name + ' in ' + t.standard_name + ' · ' + t.section_name + '. Scheduling data re-checked.') }}
    />}
    <div className="tts-foot no-print"><ChevronDown size={12}/> {loading ? 'Loading…' : periodList.length + ' time slots · ' + dbRows.length + ' saved lessons in ' + year + ' · ' + rooms.filter(r => r.is_active).length + ' rooms'}</div>
  </div>
}
