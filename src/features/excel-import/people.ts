import { supabase } from '../../lib/supabase'
import { rollNumbers } from '../peoples/rolls'
import { phoneDigits, type Person } from '../peoples/types'
import type { ImportSpec } from './ExcelImport'
import { pickOption, type Cells, type Column, type Result } from './sheet'

type Kind = 'Student' | 'Teacher' | 'Staff' | 'Driver & Cleaner'
type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
type NewPerson = { id: string; name: string; details: Record<string, string> }
type Context = { schoolId: string; isAdmin: boolean; academicYear: string; nextYear?: string | null; standards: Standard[]; load: () => Promise<Person[]>; loaded: (people: Person[]) => void }

const GENDER = ['Male', 'Female', 'Other'], RANGES = ['KG - UKG', '1 - 5', '6 - 8', '9 - 10', '11 - 12'], CONTACTS = ['Father', 'Mother', 'Guardian']
const name = (example: string): Column => ({ key: 'name', label: 'Name', required: true, example, max: 120 }), phone: Column = { key: 'phone', label: 'Mobile number', required: true, kind: 'phone', example: '9876543210' }
const place: Column[] = [{ key: 'address', label: 'Address', required: true, example: '12, North Street' }, { key: 'town_city', label: 'Town / City', required: true, example: 'Ambur' }], salary: Column = { key: 'salary_per_month', label: 'Salary per month', required: true, kind: 'number', example: '18000' }
const born: Column = { key: 'dob', label: 'Date of birth', required: true, kind: 'date', example: '25-08-2015' }, gender: Column = { key: 'gender', label: 'Gender', required: true, options: GENDER }
const higher = (standard: string) => /^Standard 1[12]$/.test(standard)

export function columnsOf(kind: Kind, c: Pick<Context, 'isAdmin' | 'academicYear' | 'nextYear' | 'standards'>): Column[] {
  if (kind === 'Teacher') return [name('Priya Raman'), { ...born, example: '14-02-1990' }, gender, { key: 'experience_subject', label: 'Experience subject', required: true, example: 'Mathematics' }, { key: 'experience_years', label: 'Experience years', required: true, kind: 'whole', max: 70, example: '6' }, { key: 'teaching_range', label: 'Teaching range', required: true, options: RANGES }, { key: 'previous_teaching_school', label: 'Previous school' }, phone, ...place, salary]
  if (kind === 'Staff') return [name('Selvi Mohan'), phone, ...place, { key: 'work_role', label: 'Role of work', required: true, example: 'Office assistant' }, salary]
  if (kind === 'Driver & Cleaner') return [name('Ravi Kumar'), phone, { key: 'work_role', label: 'Role of work', required: true, options: ['Driver', 'Cleaner'] }, ...place, salary]
  const groups = c.standards.find(s => s.name === 'Standard 11')?.groups || []
  return [
    { key: 'admission_number', label: 'Admission number', hint: 'Leave it empty to get the next number automatically', max: 40 }, name('Asha Kumar'), born, gender,
    { key: 'joining_standard', label: 'Standard', required: true, options: c.standards.map(s => s.name) },
    ...(groups.length ? [{ key: 'academic_group', label: 'Academic group', hint: 'Needed for Standards 11 and 12 only', options: groups }] : []),
    // roll numbers of the whole class follow a new student, and only the Admin may change other students
    ...(c.isAdmin ? [{ key: 'section', label: 'Section', hint: 'A section you have already created. Leave it empty to allot the student later. Roll numbers follow in A–Z order', example: 'A' }] : []),
    { key: 'father_name', label: 'Father name', example: 'Suresh Kumar' }, { key: 'father_phone', label: 'Father mobile', kind: 'phone', hint: 'At least one parent or guardian mobile is needed', example: '9876543210' },
    { key: 'mother_name', label: 'Mother name', example: 'Latha' }, { key: 'mother_phone', label: 'Mother mobile', kind: 'phone' },
    { key: 'guardian_name', label: 'Guardian name' }, { key: 'guardian_relationship', label: 'Guardian relationship', example: 'Uncle' }, { key: 'guardian_phone', label: 'Guardian mobile', kind: 'phone' },
    { key: 'primary_contact', label: 'Primary contact', hint: 'Who gets bus and SMS messages. Empty means the father, or whoever has a mobile number', options: CONTACTS },
    { key: 'address_line_1', label: 'Address line 1', required: true, example: '12, North Street' }, { key: 'address_line_2', label: 'Address line 2' }, { key: 'town_city', label: 'Town / City', required: true, example: 'Ambur' }, { key: 'sub_town', label: 'Sub-town / Village' },
    { key: 'previous_schooling', label: 'Previous school' }, ...(c.nextYear ? [{ key: 'academic_year', label: 'Academic year', hint: 'Empty means ' + c.academicYear, options: [c.academicYear, c.nextYear] }] : []),
  ]
}

/** The same rules as the form for one person, and nobody is created twice. */
export function personCheck(kind: Kind, records: Person[], c: Pick<Context, 'academicYear' | 'standards'>): (cells: Cells) => Result<NewPerson> {
  const plain = (v = '') => v.trim().toLowerCase().replace(/\s+/g, ' '), key = (n: string, d: Record<string, string>) => plain(n) + '|' + (kind === 'Student' ? d.dob : phoneDigits(d.phone))
  const ids = new Map(records.map(p => [plain(p.id), p])), people = new Map(records.filter(p => p.type === kind).map(p => [key(p.name, p.details), p.id])), inFile = new Set<string>()
  return cells => {
    const { name: raw, ...rest } = cells, d: Record<string, string> = { name: raw.replace(/\s+/g, ' '), ...rest }, id = d.admission_number || ''
    if (kind === 'Student') {
      const standard = c.standards.find(s => s.name === d.joining_standard)
      if (!d.father_phone && !d.mother_phone && !d.guardian_phone) return { problem: 'Write a mobile number for the father, mother or guardian' }
      if (d.guardian_name && !d.guardian_relationship) return { problem: 'Guardian relationship is empty' }
      if (d.primary_contact && !d[d.primary_contact.toLowerCase() + '_phone']) return { problem: 'The primary contact is the ' + d.primary_contact.toLowerCase() + ', but that mobile number is empty' }
      if (higher(d.joining_standard) && !d.academic_group) return { problem: 'Academic group is needed for ' + d.joining_standard }
      if (!higher(d.joining_standard)) delete d.academic_group
      if (d.section) {
        const known = (d.academic_group ? standard?.groupSections?.[d.academic_group] : standard?.sections) || [], found = pickOption(known, d.section) || pickOption(known, d.academic_group + '-' + d.section)
        if (!found) return { problem: [d.joining_standard, d.academic_group].filter(Boolean).join(' ') + ' has no section "' + d.section + '". ' + (known.length ? 'Its sections are ' + known.join(', ') : 'Create it first under Academic, Standards, or leave it empty') }
        d.section = found
      } else d.section = ''
      d.primary_contact = d.primary_contact || (d.father_phone ? 'Father' : d.mother_phone ? 'Mother' : 'Guardian')
      d.academic_year = d.academic_year || c.academicYear
    }
    if (kind === 'Teacher') d.joining_year = String(new Date().getFullYear())
    if (d.dob && d.dob >= new Date().toISOString().slice(0, 10)) return { problem: 'Date of birth is in the future' }
    const same = id ? ids.get(plain(id)) : undefined, who = key(d.name, d)
    if (same && plain(same.name) !== plain(d.name)) return { problem: 'Admission number ' + id + ' belongs to ' + same.name }
    if (same || people.has(who)) return { skip: 'Already saved' }
    if (inFile.has(who) || id && inFile.has('#' + plain(id))) return { problem: inFile.has(who) ? 'This person is in the file twice' : 'Admission number ' + id + ' is in the file twice' }
    inFile.add(who); if (id) inFile.add('#' + plain(id))
    return { value: { id, name: d.name, details: d } }
  }
}

async function each<T>(list: T[], work: (item: T) => Promise<void>) { let i = 0; await Promise.all(Array.from({ length: 6 }, async () => { while (i < list.length) await work(list[i++]) })) }

export function peopleImport(kind: Kind, c: Context): ImportSpec<NewPerson> {
  const words: Record<Kind, [string, string]> = { 'Student': ['student', 'students'], 'Teacher': ['teacher', 'teachers'], 'Staff': ['staff member', 'staff members'], 'Driver & Cleaner': ['driver or cleaner', 'drivers and cleaners'] }
  const category = { 'Student': 'student', 'Teacher': 'teacher', 'Staff': 'staff', 'Driver & Cleaner': 'driver_cleaner' }[kind], classes = new Map<string, [string, string, string]>()
  return {
    title: { 'Student': 'Students', 'Teacher': 'Teachers', 'Staff': 'Staff', 'Driver & Cleaner': 'Drivers and cleaners' }[kind], words: words[kind], columns: columnsOf(kind, c), nameKey: 'name',
    open: async () => { classes.clear(); return personCheck(kind, await c.load(), c) },
    warn: kind !== 'Student' ? undefined : async () => {
      const { data: sms } = await supabase.from('sms_connections').select('status').eq('school_id', c.schoolId).maybeSingle()
      if (c.isAdmin && sms?.status !== 'connected') return ''
      const { data, error } = await supabase.from('sms_automations').select('event_key').eq('school_id', c.schoolId).in('event_key', ['admission.confirmed', 'admission.number_generated']).eq('enabled', true)
      if (data?.length) return 'Admission SMS is switched on, so the parents of these students get a message. To avoid that, switch it off first under Settings, Connectors, SMS.'
      return error || !c.isAdmin ? 'If admission SMS is switched on for your school, the parents of these students get a message.' : ''
    },
    save: async people => {
      const ids: string[] = []
      await each(people.filter(p => !p.id), async () => { const { data, error } = await supabase.rpc('allocate_school_person_id', { p_school_id: c.schoolId, p_category: category }); if (error || typeof data !== 'string') throw new Error(error?.message || 'No ID number was returned'); ids.push(data) })
      ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      const rows = people.map(p => { const id = p.id || ids.shift()!; return { school_id: c.schoolId, person_id: id, record_type: kind, full_name: p.name, details: kind === 'Student' ? { ...p.details, admission_number: id } : p.details } })
      const { error } = await supabase.from('school_people').insert(rows)
      if (error) throw new Error(/duplicate key/i.test(error.message) ? 'This ID or admission number is already used' : error.message)
      for (const { details: d } of rows as { details: Record<string, string> }[]) if (d.section) classes.set([d.joining_standard, d.section, d.academic_year].join('|'), [d.joining_standard, d.section, d.academic_year])
    },
    after: async () => {
      const people = await c.load(), changed = new Map<string, Record<string, string>>(), byId = new Map(people.map(p => [p.id, p]))
      for (const [standard, section, year] of classes.values()) for (const [id, roll] of rollNumbers(people, standard, section, year, c.academicYear)) { const d = byId.get(id)!.details; if (roll && d.roll_number !== roll) changed.set(id, { ...d, roll_number: roll }) }
      let failed = ''
      await each([...changed], async ([id, details]) => { const { error } = await supabase.from('school_people').update({ details, updated_at: new Date().toISOString() }).eq('school_id', c.schoolId).eq('person_id', id); if (error) { failed = error.message; changed.delete(id) } })
      c.loaded(people.map(p => changed.has(p.id) ? { ...p, details: changed.get(p.id)! } : p))
      if (failed) throw new Error('Some roll numbers could not be set: ' + failed + ' Allot any student of the class again to set them.')
    },
    next: kind === 'Teacher' ? 'To let them take attendance, create their logins under Settings, Users & Passwords.' : kind === 'Staff' ? 'To give them a login, open Settings, Users & Passwords.' : kind === 'Student' ? 'Photos and certificates are added in the student record and under Documentation.' : undefined,
  }
}
