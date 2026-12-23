import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, GraduationCap } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField, type PanelDocument } from '../common/FilterPanel'
import { tableDoc, type DocSection } from '../documents'
import { PersonPhoto } from '../peoples/photos'
import type { Person } from '../peoples/types'
import { classroomQrUrl, classTeacherId, qrCorner, qrSheet, standardQrs, type ClassAssignment } from './standardQr'

type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
export type SectionItem = { key: string; label: string; section: string; group: string }
const isHigher = (name: string) => name === 'Standard 11' || name === 'Standard 12'
export function sectionsOf(row?: Standard): SectionItem[] {
  if (!row) return []
  if (isHigher(row.name)) return Object.entries(row.groupSections || {}).flatMap(([group, list]) => list.map(section => ({ key: group + '|' + section, label: section, section, group })))
  return (row.sections || []).map(section => ({ key: section, label: section, section, group: '' }))
}
const headOf = (d: Record<string, unknown>) => { const raw = d.head_of_standards; if (Array.isArray(raw)) return raw.map(String); if (typeof raw !== 'string' || !raw.trim()) return []; try { const p = JSON.parse(raw); if (Array.isArray(p)) return p.map(String) } catch { /* a plain list */ } return raw.split(',').map(s => s.trim()) }
const TABS = ['Overview', 'Manage sections', 'Allot students and teachers'] as const

/** Standards → one standard → one section. Every standard has one permanent QR code that never changes. */
export default function Standards({ schoolId, academicYear, standards, records, selected, onSelect, manage, allot }: {
  schoolId: string; academicYear: string; standards: Standard[]; records: Person[]; selected: string; onSelect: (name: string) => void; manage: ReactNode; allot: ReactNode
}) {
  const [open, setOpen] = useState(false), [sectionKey, setSectionKey] = useState(''), [tab, setTab] = useState<typeof TABS[number]>('Overview')
  const [rows, setRows] = useState<ClassAssignment[]>([]), [qrs, setQrs] = useState<Record<string, string>>({}), [error, setError] = useState(''), [only, setOnly] = useState(''), [size, setSize] = useState('Any')
  const names = standards.map(s => s.name).join('|')
  useEffect(() => {
    let live = true
    standardQrs(schoolId, names.split('|').filter(Boolean)).then(v => { if (live) { setQrs(v); setError('') } }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [schoolId, names])
  useEffect(() => {
    let live = true
    void supabase.from('school_teacher_class_assignments').select('teacher_person_id,standard_name,section_name,subject_name').eq('school_id', schoolId).eq('is_active', true).then(({ data }) => { if (live && data) setRows(data as ClassAssignment[]) })
    return () => { live = false }
  }, [schoolId, open, tab])
  const people = useMemo(() => new Map(records.map(p => [p.id, p])), [records])
  const studentsOf = (standard: string, item?: SectionItem) => records.filter(p => p.type === 'Student' && p.details.joining_standard === standard && (!item || (p.details.section === item.section && (!item.group || !p.details.academic_group || p.details.academic_group === item.group)))).sort((a, b) => (a.details.roll_number || '~').localeCompare(b.details.roll_number || '~', undefined, { numeric: true }) || a.name.localeCompare(b.name))
  const gender = (list: Person[], g: string) => list.filter(p => p.details.gender === g).length
  const teacherName = (id: string | null) => id ? people.get(id)?.name || id : 'Not assigned'
  const coordinator = (standard: string) => records.find(p => p.type === 'Teacher' && headOf(p.details).includes(standard))
  const classTeachers = (row: Standard) => sectionsOf(row).map(s => [s.label, classTeacherId(rows, row.name, s.section)] as const)

  const fields: FilterField[] = [{ key: 'standard', label: 'Standard', value: only, onChange: setOnly, options: [{ value: '', label: 'All' }, ...standards.map(s => s.name)] }, { key: 'students', label: 'Students', value: size, onChange: setSize, options: ['Any', 'With students', 'Without students'] }]
  const visible = standards.filter(s => (!only || s.name === only) && (size === 'Any' || (size === 'With students') === studentsOf(s.name).length > 0))
  const sheets = (list: Standard[]) => async () => {
    const ready = list.filter(s => qrs[s.name]); if (!ready.length) return error || 'The QR codes are still loading. Try again in a moment.'
    const sections: DocSection[] = []; for (const s of ready) sections.push(await qrSheet(s.name, sectionsOf(s).map(x => x.label), qrs[s.name]))
    return { title: 'Attendance QR code', academicYear, fileName: ready.length === 1 ? 'QR ' + ready[0].name : 'QR all standards', orientation: 'portrait' as const, sections }
  }
  const studentTable = (list: Person[]) => ({ kind: 'table' as const, head: ['No.', 'Roll no.', 'Admission no.', 'Student name', 'Gender', 'Section'], rows: list.map((p, i) => [i + 1, p.details.roll_number, p.id, p.name, p.details.gender, p.details.section]) })
  const listDocs: PanelDocument[] = [
    { id: 'list', label: 'Standards and sections', build: scope => tableDoc({ title: 'Standards and sections', academicYear, fileName: 'Standards and sections', filters: scope === 'filtered' ? describeFilters(fields) : undefined, head: ['Standard', 'Section', 'Class teacher', 'Students', 'Boys', 'Girls'], rows: (scope === 'all' ? standards : visible).flatMap(s => { const items = sectionsOf(s); return items.length ? items.map(i => { const l = studentsOf(s.name, i); return [s.name, i.label, teacherName(classTeacherId(rows, s.name, i.section)), l.length, gender(l, 'Male'), gender(l, 'Female')] }) : [[s.name, '—', '—', studentsOf(s.name).length, gender(studentsOf(s.name), 'Male'), gender(studentsOf(s.name), 'Female')]] }) }) },
    { id: 'qr', label: 'QR code sheets', build: scope => sheets(scope === 'all' ? standards : visible)() },
  ]

  const row = standards.find(s => s.name === selected), items = sectionsOf(row), item = items.find(i => i.key === sectionKey)
  if (open && row && item) {
    const list = studentsOf(row.name, item), teacher = classTeacherId(rows, row.name, item.section), subjects = rows.filter(a => a.standard_name === row.name && a.section_name === item.section && a.subject_name)
    return <DetailView title={row.name + ' ' + item.label} subtitle={'Academic year ' + academicYear} back={row.name} onBack={() => setSectionKey('')}
      actions={<FilterPanel schoolId={schoolId} documents={[{ id: 'register', label: 'Section register', scopes: ['all'], build: async () => ({ title: 'Section register', academicYear, fileName: 'Register ' + row.name + ' ' + item.label, sections: [{ name: row.name + ' ' + item.label, corner: await qrCorner(row.name, qrs[row.name]), blocks: [{ kind: 'facts', items: [['Standard', row.name], ['Section', item.label], ['Class teacher', teacherName(teacher)], ['Students', list.length], ['Boys', gender(list, 'Male')], ['Girls', gender(list, 'Female')]] }, studentTable(list)] }] }) }]}/>}>
      <Facts items={[['Class teacher', teacherName(teacher)], ['Students', list.length], ['Boys', gender(list, 'Male')], ['Girls', gender(list, 'Female')]]}/>
      {subjects.length > 0 && <><h3 className="pg-section">Subject teachers</h3><Facts items={subjects.map(a => [a.subject_name!, teacherName(a.teacher_person_id)])}/></>}
      <h3 className="pg-section">Students</h3>
      {list.length ? <div className="pg-table"><table><thead><tr><th>Roll no.</th><th>Student</th><th>Gender</th></tr></thead><tbody>{list.map(p => <tr key={p.id}><td>{p.details.roll_number || '—'}</td><td><div className="pg-row"><PersonPhoto name={p.name} path={p.photo}/><div><b>{p.name}</b><small>{p.id}</small></div></div></td><td>{p.details.gender || '—'}</td></tr>)}</tbody></table></div> : <div className="pg-empty"><b>No students in this section</b>Allot students on the page of the standard.</div>}
    </DetailView>
  }
  if (open && row) {
    const list = studentsOf(row.name), head = coordinator(row.name), teachers = [...new Set(rows.filter(a => a.standard_name === row.name).map(a => a.teacher_person_id))], token = qrs[row.name], waiting = list.filter(p => !p.details.section).length
    return <DetailView title={row.name} subtitle={'Academic year ' + academicYear} back="All standards" onBack={() => { setOpen(false); setTab('Overview') }}
      actions={<FilterPanel schoolId={schoolId} documents={[{ id: 'qr', label: 'QR code sheet', scopes: ['all'], build: sheets([row]) }, { id: 'students', label: 'Student list', scopes: ['all'], build: () => list.length ? { title: row.name + ' student list', academicYear, fileName: row.name + ' students', sections: [{ name: row.name, blocks: [{ kind: 'facts', items: [['Students', list.length], ['Boys', gender(list, 'Male')], ['Girls', gender(list, 'Female')], ['Sections', items.length]] }, studentTable(list)] }] } : 'There are no students in this standard.' }]}/>}>
      <div className="pg-tabs" role="tablist">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Manage sections' ? manage : tab === 'Allot students and teachers' ? allot : <>
        <div className="std-top"><div>
          <div className="pg-stats"><div><b>{list.length}</b><span>Students</span></div><div><b>{gender(list, 'Male')}</b><span>Boys</span></div><div><b>{gender(list, 'Female')}</b><span>Girls</span></div><div><b>{items.length}</b><span>Sections</span></div></div>
          <Facts items={[['Head of standard', head?.name || 'Not assigned'], ['Assigned teachers', teachers.length ? teachers.map(teacherName).join(', ') : 'None yet'], ['Class teachers', classTeachers(row).filter(([, t]) => t).map(([s, t]) => s + ': ' + teacherName(t)).join(', ') || 'Not assigned']]}/>
          {waiting > 0 && <p className="pg-note is-warn">{waiting} {waiting === 1 ? 'student has' : 'students have'} no section yet.</p>}
        </div><figure className="std-qr">{token ? <QRCodeSVG value={classroomQrUrl(token)} size={168} level="M" marginSize={4}/> : <span role="status">{error || 'Loading QR code…'}</span>}<figcaption><b>{row.name} attendance QR</b><small>Permanent. It stays the same when students, teachers or the year change.</small></figcaption></figure></div>
        <h3 className="pg-section">Sections</h3>
        {items.length ? <div className="pg-table"><table><thead><tr><th>Section</th><th>Class teacher</th><th>Students</th><th>Boys</th><th>Girls</th><th/></tr></thead><tbody>{items.map(i => { const l = studentsOf(row.name, i); return <tr key={i.key}><td><b>{i.label}</b>{i.group && <small>{i.group}</small>}</td><td>{teacherName(classTeacherId(rows, row.name, i.section))}</td><td>{l.length}</td><td>{gender(l, 'Male')}</td><td>{gender(l, 'Female')}</td><td className="num"><button type="button" className="pg-view" aria-label={'View section ' + i.label} onClick={() => setSectionKey(i.key)}>View</button></td></tr> })}</tbody></table></div>
          : <div className="pg-empty"><b>No sections yet</b>Add them under Manage sections.</div>}
      </>}
    </DetailView>
  }
  return <section className="workspace-panel">
    <PageHead title="Standards" text="Choose a standard to see its students, sections, teachers and permanent QR code."><Badge>{visible.length} standards</Badge><FilterPanel schoolId={schoolId} fields={fields} documents={listDocs}/></PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    <div className="std-grid">{visible.map(s => { const count = studentsOf(s.name).length, n = sectionsOf(s).length; return <button key={s.name} type="button" className="std-card" onClick={() => { onSelect(s.name); setOpen(true); setSectionKey(''); setTab('Overview') }}><GraduationCap size={20}/><span><b>{s.name}</b><small>{count} {count === 1 ? 'student' : 'students'} · {n} {n === 1 ? 'section' : 'sections'}</small></span><ChevronRight size={16}/></button> })}</div>
    {!visible.length && <div className="pg-empty"><b>No standard matches these filters</b></div>}
  </section>
}
