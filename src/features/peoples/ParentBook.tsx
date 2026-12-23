import { useMemo, useState, type FormEvent } from 'react'
import { Pencil, Users } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { PersonPhoto } from './photos'
import { classOf, contactsOf, parentName, parentsOf, phoneDigits, primaryPhone, type Parent, type Person } from './types'

const FORM: [keyof Parent, string][] = [['father_name', 'Father name'], ['father_phone', 'Father mobile'], ['mother_name', 'Mother name'], ['mother_phone', 'Mother mobile'], ['guardian_name', 'Guardian name'], ['guardian_phone', 'Guardian mobile'], ['guardian_relationship', 'Guardian relationship']]

export default function ParentBook({ schoolId, academicYear, records, notify, onChanged, onOpenStudent }: { schoolId: string; academicYear: string; records: Person[]; notify: (message: string) => void; onChanged: (ids: string[], details: Record<string, string>) => void; onOpenStudent?: (id: string) => void }) {
  const parents = useMemo(() => parentsOf(records), [records])
  const [search, setSearch] = useState(''), [standard, setStandard] = useState(''), [size, setSize] = useState('Any'), [openChild, setOpenChild] = useState<string | null>(null), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [shown, setShown] = useState(60)
  const standards = [...new Set(parents.flatMap(p => p.children.map(c => c.details.joining_standard)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase(), digits = phoneDigits(search)
    return parents.filter(f => (!standard || f.children.some(c => c.details.joining_standard === standard)) && (size === 'Any' || (size === 'More than one child') === f.children.length > 1)
      && (!q || [f.father_name, f.mother_name, f.guardian_name, ...f.children.flatMap(c => [c.name, c.id])].some(v => v.toLowerCase().includes(q)) || (digits.length >= 3 && [f.father_phone, f.mother_phone, f.guardian_phone].some(p => phoneDigits(p).includes(digits)))))
  }, [parents, search, standard, size])
  const fields: FilterField[] = [
    { key: 'search', label: 'Parent, mobile or student', type: 'search', value: search, onChange: setSearch, placeholder: 'Search' },
    { key: 'standard', label: 'Standard of a child', value: standard, onChange: setStandard, options: [{ value: '', label: 'All' }, ...standards] },
    { key: 'size', label: 'Children', value: size, onChange: setSize, options: ['Any', 'One child', 'More than one child'] },
  ]
  const build = (scope: 'filtered' | 'all') => {
    const list = scope === 'all' ? parents : rows
    if (!list.length) return 'There are no parents to print with these filters.'
    return tableDoc({ title: 'Parent book', academicYear, fileName: 'Parent book', filters: scope === 'filtered' ? describeFilters(fields) : undefined, facts: [['Families', list.length], ['Students', list.reduce((n, f) => n + f.children.length, 0)]],
      head: ['No.', 'Parents and contact', 'Linked students', 'Address'], rows: list.map((f, i) => [i + 1, contactsOf(f).map(([r, n, p]) => r + ': ' + [n, p].filter(Boolean).join(', ')).join('\n'), f.children.map(c => c.name + ' (' + c.id + ')' + (classOf(c.details) ? ', ' + classOf(c.details) : '')).join('\n'), [f.address, f.town_city, f.sub_town].filter(Boolean).join(', ')]) })
  }
  const open = openChild ? parents.find(f => f.children.some(c => c.id === openChild)) : null
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!open) return
    const data = Object.fromEntries([...new FormData(event.currentTarget)].map(([k, v]) => [k, String(v).trim()]))
    const changes: Record<string, string> = {}
    for (const [k, v] of Object.entries(data)) { const old = open[k as keyof Parent] as string; if (k.endsWith('_phone') ? phoneDigits(v) !== phoneDigits(old) : v !== old) changes[k] = v }
    if (!Object.keys(changes).length) { setEditing(false); return }
    setBusy(true); setError('')
    const ids = open.children.map(c => c.id), { error: failed } = await supabase.rpc('update_school_parent', { p_school_id: schoolId, p_student_ids: ids, p_changes: changes })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    for (const k of Object.keys(changes)) if (k.endsWith('_phone') && changes[k]) changes[k] = '+91' + phoneDigits(changes[k])
    onChanged(ids, changes); setEditing(false); notify('Parent details saved for ' + ids.length + (ids.length === 1 ? ' student.' : ' students.'))
  }
  if (open) return <DetailView title={parentName(open)} subtitle={open.children.length + (open.children.length === 1 ? ' linked student' : ' linked students')} back="Parent book" onBack={() => { setOpenChild(null); setEditing(false); setError('') }}
    actions={!editing && <button type="button" className="secondary-action" onClick={() => setEditing(true)}><Pencil size={15}/> Edit details</button>}>
    {editing ? <form onSubmit={save}><div className="pg-form">
      {FORM.map(([k, label]) => <label key={k}>{label}<input name={k} defaultValue={k.endsWith('_phone') ? phoneDigits(open[k] as string) : open[k] as string} maxLength={k.endsWith('_phone') ? 10 : 160} inputMode={k.endsWith('_phone') ? 'numeric' : undefined} pattern={k.endsWith('_phone') ? '[6-9][0-9]{9}' : undefined} title={k.endsWith('_phone') ? '10-digit mobile number' : undefined}/></label>)}
      <label>Primary contact<select name="primary_contact" defaultValue={open.primary_contact}><option>Father</option><option>Mother</option><option>Guardian</option></select></label>
      <label className="is-wide">Address<input name="address" defaultValue={open.address} maxLength={160}/></label>
      <label>Town / City<input name="town_city" defaultValue={open.town_city} maxLength={160}/></label><label>Village / Area<input name="sub_town" defaultValue={open.sub_town} maxLength={160}/></label>
    </div><p className="pg-note" style={{ marginTop: 12 }}>The change is saved on every linked student, so the family stays one entry.</p>{error && <p className="pg-note is-error" role="alert">{error}</p>}
      <div className="pg-actions"><button className="primary-action" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="secondary-action" onClick={() => { setEditing(false); setError('') }}>Cancel</button></div></form>
      : <Facts items={[...contactsOf(open).map(([r, n, p]) => [r, <>{n || 'Name not entered'}{p && <><br/><a href={'tel:' + p}>{p}</a></>}</>] as [string, React.ReactNode]), ['Primary contact', open.primary_contact], ['Address', [open.address, open.town_city, open.sub_town].filter(Boolean).join(', ')]]}/>}
    <h3 className="pg-section">Linked students</h3>
    <div className="pg-table"><table><thead><tr><th>Student</th><th>Standard</th><th>Bus route</th><th/></tr></thead><tbody>{open.children.map(c => <tr key={c.id}><td><div className="pg-row"><PersonPhoto name={c.name} path={c.photo}/><div><b>{c.name}</b><small>{c.id}</small></div></div></td><td>{classOf(c.details) || 'Not allotted'}</td><td>{c.details.bus_route || '—'}</td><td className="num">{onOpenStudent && <button type="button" className="pg-view" aria-label={'View ' + c.name} onClick={() => onOpenStudent(c.id)}>View</button>}</td></tr>)}</tbody></table></div>
  </DetailView>
  return <section className="workspace-panel">
    <PageHead title="Parent book" text="Students who share a parent mobile number are kept as one family."><Badge>{rows.length === parents.length ? parents.length + ' families' : rows.length + ' of ' + parents.length}</Badge><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'parents', label: 'Parent book', build }]}/></PageHead>
    {rows.length ? <div className="pg-table"><table><thead><tr><th>Parents</th><th>Primary mobile</th><th>Linked students</th><th/></tr></thead><tbody>{rows.slice(0, shown).map(f => <tr key={f.key}><td><b>{parentName(f)}</b><small>{f.primary_contact} is the primary contact</small></td><td>{primaryPhone(f) || '—'}</td><td>{f.children.map(c => <small key={c.id} style={{ color: 'inherit' }}>{c.name}{classOf(c.details) && ' · ' + classOf(c.details)}</small>)}</td><td className="num"><button type="button" className="pg-view" aria-label={'View ' + parentName(f)} onClick={() => setOpenChild(f.children[0].id)}>View</button></td></tr>)}</tbody></table></div>
      : <div className="pg-empty"><Users size={24}/><b>{parents.length ? 'No family matches these filters' : 'No parents yet'}</b>{parents.length ? 'Change or reset the filters.' : 'Parents appear here when a student is admitted with a parent mobile number.'}</div>}
    {rows.length > shown && <div className="pg-actions"><button type="button" className="secondary-action" onClick={() => setShown(n => n + 120)}>Show more ({rows.length - shown} left)</button></div>}
  </section>
}
