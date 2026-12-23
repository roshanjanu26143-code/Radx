export type Person = { id: string; type: string; name: string; details: Record<string, string>; photo?: string | null }
const OLD_NAMES: [string, string][] = [['father_phone', 'father_mobile'], ['mother_phone', 'mother_mobile'], ['guardian_phone', 'guardian_mobile'], ['phone', 'mobile'], ['town_city', 'town'], ['dob', 'date_of_birth'], ['work_role', 'role_of_work'], ['joining_standard', 'standard']]
/** Records imported earlier use other field names. They are read under today's names; what is saved stays as it is. */
export const readDetails = (details: Record<string, string> | null): Record<string, string> => { const d = { ...(details || {}) }; for (const [now, old] of OLD_NAMES) if (d[now] === undefined && d[old]) d[now] = d[old]; return d }
export const phoneDigits = (value?: string | null) => { const d = (value || '').replace(/\D/g, ''); return d.length > 10 ? d.slice(-10) : d }
export const addressOf = (d: Record<string, string>) => [d.address || [d.address_line_1, d.address_line_2].filter(Boolean).join(', '), d.town_city, d.sub_town].filter(Boolean).join(', ')
export const classOf = (d: Record<string, string>) => [d.joining_standard, d.academic_group, d.section].filter(Boolean).join(' ')

export type Parent = {
  key: string; father_name: string; father_phone: string; mother_name: string; mother_phone: string; guardian_name: string; guardian_phone: string; guardian_relationship: string
  primary_contact: string; address: string; town_city: string; sub_town: string; children: Person[]
}
const FIELDS = ['father_name', 'father_phone', 'mother_name', 'mother_phone', 'guardian_name', 'guardian_phone', 'guardian_relationship', 'primary_contact', 'town_city', 'sub_town'] as const
const clean = (v?: string) => v && v.trim() !== '-' ? v.trim() : ''
/** One entry per family: students who share any parent or guardian mobile number belong to the same parents, so nobody is listed twice. */
export function parentsOf(records: Person[]): Parent[] {
  const students = records.filter(p => p.type === 'Student'), root = students.map((_, i) => i), first = new Map<string, number>()
  const find = (i: number): number => root[i] === i ? i : (root[i] = find(root[i]))
  students.forEach((s, i) => [s.details.father_phone, s.details.mother_phone, s.details.guardian_phone].map(phoneDigits).filter(d => d.length === 10).forEach(d => { const j = first.get(d); if (j === undefined) first.set(d, i); else root[find(i)] = find(j) }))
  const families = new Map<number, Parent>()
  students.forEach((s, i) => {
    const r = find(i), d = s.details
    let f = families.get(r)
    if (!f) { f = { key: s.id, father_name: '', father_phone: '', mother_name: '', mother_phone: '', guardian_name: '', guardian_phone: '', guardian_relationship: '', primary_contact: '', address: '', town_city: '', sub_town: '', children: [] }; families.set(r, f) }
    for (const k of FIELDS) if (!f[k]) f[k] = clean(d[k])
    if (!f.address) f.address = clean(d.address) || [d.address_line_1, d.address_line_2].map(clean).filter(Boolean).join(', ')
    f.children.push(s)
  })
  return [...families.values()].map(f => ({ ...f, key: f.children.map(c => c.id).sort()[0], primary_contact: f.primary_contact || (f.father_phone ? 'Father' : f.mother_phone ? 'Mother' : 'Guardian') })).sort((a, b) => parentName(a).localeCompare(parentName(b)))
}
export const parentName = (f: Parent) => f.father_name && f.mother_name ? f.father_name + ' & ' + f.mother_name : f.father_name || f.mother_name || (f.guardian_name ? f.guardian_name + ' (Guardian)' : 'Parent of ' + f.children[0]?.name)
export const primaryPhone = (f: Parent) => (f.primary_contact === 'Mother' ? f.mother_phone : f.primary_contact === 'Guardian' ? f.guardian_phone : f.father_phone) || f.father_phone || f.mother_phone || f.guardian_phone
export const contactsOf = (f: Parent) => [['Father', f.father_name, f.father_phone], ['Mother', f.mother_name, f.mother_phone], [f.guardian_relationship ? 'Guardian (' + f.guardian_relationship + ')' : 'Guardian', f.guardian_name, f.guardian_phone]].filter(r => r[1] || r[2]) as [string, string, string][]
