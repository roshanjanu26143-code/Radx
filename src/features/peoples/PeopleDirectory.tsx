import { useMemo, useState } from 'react'
import { Users } from 'lucide-react'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { PersonPhoto, PhotoEditor } from './photos'
import { addressOf, classOf, type Person } from './types'

type Kind = 'Students' | 'Teachers' | 'Staff' | 'Driver & Cleaner'
const WORDS: Record<Kind, { title: string; one: string; text: string; empty: string }> = {
  'Students': { title: 'Students', one: 'student', text: 'Every admitted student with class, parents and contact details.', empty: 'Admit a student under Admission.' },
  'Teachers': { title: 'Teachers', one: 'teacher', text: 'Teaching staff with subject, range and contact details.', empty: 'Add a teacher under Admission.' },
  'Staff': { title: 'Staff', one: 'staff member', text: 'Office and support staff.', empty: 'Add a staff member under Admission.' },
  'Driver & Cleaner': { title: 'Drivers & cleaners', one: 'person', text: 'Transport staff with role and contact details.', empty: 'Add a driver or cleaner under Admission.' },
}
const LABEL: Record<string, string> = { dob: 'Date of birth', joining_standard: 'Standard', academic_group: 'Group', roll_number: 'Roll number', work_role: 'Role', experience_subject: 'Subject', experience_years: 'Experience (years)', teaching_range: 'Teaching range', town_city: 'Town / City', sub_town: 'Village / Area', address_line_1: 'Address', address_line_2: 'Address line 2', previous_teaching_school: 'Previous school', email: 'Email', phone: 'Mobile', salary_per_month: 'Salary per month' }
const labelOf = (k: string) => LABEL[k] || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ')
/** Internal values and files, which have their own pages. */
const HIDDEN = new Set(['admission_number', 'document_files', 'head_of_standards', 'initial_password', 'staff_password', 'attendance_password'])
const choices = (all: string, values: (string | undefined)[]) => [{ value: '', label: all }, ...[...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(v => ({ value: v, label: v }))]
const PAGE = 60

export default function PeopleDirectory({ schoolId, academicYear, kind, records, openId, onOpen, canEditPhoto, onPhoto, notify }: {
  schoolId: string; academicYear: string; kind: Kind; records: Person[]; openId: string | null; onOpen: (id: string | null) => void
  canEditPhoto: boolean; onPhoto: (id: string, path: string | null) => void; notify: (message: string) => void
}) {
  const words = WORDS[kind], [search, setSearch] = useState(''), [group, setGroup] = useState(''), [section, setSection] = useState(''), [gender, setGender] = useState(''), [photo, setPhoto] = useState('Any'), [shown, setShown] = useState(PAGE)
  const groupKey = kind === 'Students' ? 'joining_standard' : kind === 'Teachers' ? 'experience_subject' : 'work_role', groupLabel = kind === 'Students' ? 'Standard' : kind === 'Teachers' ? 'Subject' : 'Role'
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return records.filter(p => (!group || p.details[groupKey] === group) && (!section || p.details.section === section) && (!gender || p.details.gender === gender) && (photo === 'Any' || (photo === 'With photo') === !!p.photo)
      && (!q || [p.name, p.id, p.details.phone, p.details.roll_number, p.details.father_phone, p.details.mother_phone, p.details.town_city].some(v => v?.toLowerCase().includes(q)))).sort((a, b) => a.name.localeCompare(b.name))
  }, [records, search, group, section, gender, photo, groupKey])
  const student = kind === 'Students'
  const fields: FilterField[] = [
    { key: 'search', label: 'Name, ID or mobile', type: 'search', value: search, onChange: v => { setSearch(v); setShown(PAGE) }, placeholder: 'Search' },
    { key: 'group', label: groupLabel, value: group, onChange: v => { setGroup(v); setSection('') }, options: choices('All', records.map(p => p.details[groupKey])) },
    ...(student ? [{ key: 'section', label: 'Section', value: section, onChange: setSection, options: choices('All', records.filter(p => !group || p.details.joining_standard === group).map(p => p.details.section)) }] : []),
    ...(kind === 'Students' || kind === 'Teachers' ? [{ key: 'gender', label: 'Gender', value: gender, onChange: setGender, options: choices('All', records.map(p => p.details.gender)) }] : []),
    { key: 'photo', label: 'Photo', value: photo, onChange: setPhoto, options: ['Any', 'With photo', 'Without photo'] },
  ]
  const phoneOf = (p: Person) => p.details.phone || p.details[(p.details.primary_contact || 'father').toLowerCase() + '_phone'] || p.details.father_phone || p.details.mother_phone || p.details.guardian_phone || ''
  const list = (scope: 'filtered' | 'all') => {
    const people = scope === 'all' ? [...records].sort((a, b) => a.name.localeCompare(b.name)) : rows
    if (!people.length) return 'There is nobody to print with these filters.'
    return tableDoc({ title: words.title + ' list', academicYear, fileName: words.title, filters: scope === 'filtered' ? describeFilters(fields) : undefined, facts: [['Total', people.length]],
      head: student ? ['No.', 'Admission no.', 'Name', 'Standard & section', 'Roll no.', 'Gender', 'Parent mobile', 'Town'] : ['No.', 'ID', 'Name', groupLabel, 'Mobile', 'Address'],
      rows: people.map((p, i) => student ? [i + 1, p.id, p.name, classOf(p.details), p.details.roll_number, p.details.gender, phoneOf(p), p.details.town_city] : [i + 1, p.id, p.name, p.details[groupKey], phoneOf(p), addressOf(p.details)]) })
  }
  const open = openId ? records.find(p => p.id === openId) : null
  if (open) {
    const facts = Object.entries(open.details).filter(([k, v]) => !HIDDEN.has(k) && typeof v === 'string' && v && v !== '-').map(([k, v]) => [labelOf(k), v] as [string, string])
    return <DetailView title={open.name} badge={<Badge tone="blue">{open.type}</Badge>} subtitle={open.id + (student && classOf(open.details) ? ' · ' + classOf(open.details) : '')} back={'All ' + words.title.toLowerCase()} onBack={() => onOpen(null)}
      actions={<FilterPanel schoolId={schoolId} documents={[{ id: 'profile', label: 'Profile', scopes: ['all'], build: () => ({ title: open.type + ' profile', academicYear, fileName: open.name + ' ' + open.id, sections: [{ name: 'Profile', blocks: [{ kind: 'facts', items: [['Name', open.name], ['ID', open.id], ...facts] }] }] }) }]}/>}>
      {canEditPhoto ? <PhotoEditor schoolId={schoolId} person={open} notify={notify} onSaved={path => onPhoto(open.id, path)}/> : <div className="pp-edit"><PersonPhoto name={open.name} path={open.photo} size={96}/></div>}
      <Facts items={facts}/>
    </DetailView>
  }
  return <section className="workspace-panel">
    <PageHead title={words.title} text={words.text}><Badge>{rows.length === records.length ? records.length : rows.length + ' of ' + records.length}</Badge><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'list', label: words.title + ' list', build: list }]}/></PageHead>
    {rows.length ? <div className="pg-table"><table><thead><tr><th>Name</th><th>{student ? 'Standard' : groupLabel}</th>{student && <th>Roll no.</th>}<th>Mobile</th><th><span className="sr-only">Open</span></th></tr></thead><tbody>
      {rows.slice(0, shown).map(p => <tr key={p.id}><td><div className="pg-row"><PersonPhoto name={p.name} path={p.photo}/><div><b>{p.name}</b><small>{p.id}</small></div></div></td><td>{student ? classOf(p.details) || p.details.group_status || (p.details.status && p.details.status !== 'Active' ? p.details.status : 'Not allotted') : p.details[groupKey] || '—'}</td>{student && <td>{p.details.roll_number || '—'}</td>}<td>{phoneOf(p) || '—'}</td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + p.name} onClick={() => onOpen(p.id)}>View</button></td></tr>)}
    </tbody></table></div> : <div className="pg-empty"><Users size={24}/><b>{records.length ? 'Nobody matches these filters' : 'No ' + words.title.toLowerCase() + ' yet'}</b>{records.length ? 'Change or reset the filters.' : words.empty}</div>}
    {rows.length > shown && <div className="pg-actions"><button type="button" className="secondary-action" onClick={() => setShown(n => n + PAGE * 2)}>Show more ({rows.length - shown} left)</button></div>}
  </section>
}
