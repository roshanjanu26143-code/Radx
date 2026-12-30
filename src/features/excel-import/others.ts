import { supabase } from '../../lib/supabase'
import { pickOption, pickStandards } from './sheet'
import type { ImportSpec } from './ExcelImport'

const plain = (v: string | null | undefined) => (v || '').trim().toLowerCase().replace(/\s+/g, ' ')
const check = (error: { message: string } | null) => { if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'This already exists' : error.message) }
const me = async () => (await supabase.auth.getUser()).data.user?.id || null
const examples = 'Write 1, 2, 3 or 6-8 or All'

/* ---------- fees ---------- */
type Fee = { academic_year: string; standard_name: string; fee_name: string; is_active: boolean }
type NewFee = { academic_year: string; standards: string[]; fee_name: string; amount: number; due_date: string | null; notes: string | null }
export function feeImport(c: { schoolId: string; years: string[]; standards: string[]; fees: Fee[]; reload: () => Promise<void> }): ImportSpec<NewFee> {
  return {
    title: 'Fee structure', words: ['fee', 'fees'], nameKey: 'fee_name',
    columns: [{ key: 'fee_name', label: 'Fee name', required: true, max: 80, example: 'Tuition fee' }, { key: 'standards', label: 'Standards', required: true, hint: examples, example: '6-8' }, { key: 'amount', label: 'Amount', required: true, kind: 'number', example: '12000' }, { key: 'due_date', label: 'Due date', kind: 'date', example: '15-06-2027' }, { key: 'academic_year', label: 'Academic year', hint: 'Empty means ' + c.years[0], options: c.years }, { key: 'notes', label: 'Notes', max: 200 }],
    open: () => {
      const key = (year: string, standard: string, name: string) => [year, standard, plain(name)].join('|'), saved = new Set(c.fees.filter(f => f.is_active).map(f => key(f.academic_year, f.standard_name, f.fee_name))), inFile = new Set<string>()
      return d => {
        const list = pickStandards(c.standards, d.standards), year = d.academic_year || c.years[0]
        if (!Array.isArray(list)) return list
        if (!(Number(d.amount) > 0)) return { problem: 'Amount must be more than 0' }
        const twice = list.filter(s => inFile.has(key(year, s, d.fee_name))); if (twice.length) return { problem: 'This fee is in the file twice for ' + twice.join(', ') }
        const fresh = list.filter(s => !saved.has(key(year, s, d.fee_name))); list.forEach(s => inFile.add(key(year, s, d.fee_name)))
        return fresh.length ? { value: { academic_year: year, standards: fresh, fee_name: d.fee_name, amount: Number(d.amount), due_date: d.due_date || null, notes: d.notes || null } } : { skip: 'Already saved' }
      }
    },
    save: async list => { const created_by = await me(); check((await supabase.from('school_fee_structures').insert(list.flatMap(({ standards, ...f }) => standards.map(standard_name => ({ ...f, standard_name, school_id: c.schoolId, created_by }))))).error) },
    after: c.reload,
  }
}

/* ---------- subjects ---------- */
type Subject = { standard_name: string; subject_name: string; group_name: string; is_active: boolean }
type NewSubject = { subject_name: string; subject_code: string | null; subject_type: string; group_name: string; standards: string[] }
export function subjectImport(c: { schoolId: string; academicYear: string; standards: string[]; groups: string[]; categories: readonly string[]; subjects: Subject[]; reload: () => Promise<void> }): ImportSpec<NewSubject> {
  return {
    title: 'Subjects', words: ['subject', 'subjects'], nameKey: 'subject_name',
    columns: [{ key: 'subject_name', label: 'Subject name', required: true, max: 120, example: 'Mathematics' }, { key: 'subject_code', label: 'Subject code', max: 30, example: 'MAT' }, { key: 'subject_type', label: 'Category', required: true, hint: 'Elective means students may choose it', options: [...c.categories] }, { key: 'standards', label: 'Standards', required: true, hint: examples, example: '6-10' }, { key: 'group_name', label: 'Group', hint: 'Only for a subject of one group in Standards 11 and 12', options: c.groups }],
    open: () => {
      const key = (standard: string, group: string, name: string) => [standard, group, plain(name)].join('|'), saved = new Map(c.subjects.map(s => [key(s.standard_name, s.group_name || '', s.subject_name), s.is_active])), inFile = new Set<string>()
      return d => {
        const list = pickStandards(c.standards, d.standards), group = d.group_name || '', k = (s: string) => key(s, group, d.subject_name)
        if (!Array.isArray(list)) return list
        if (group && list.some(s => !/^Standard 1[12]$/.test(s))) return { problem: 'A group is only for Standards 11 and 12' }
        const twice = list.filter(s => inFile.has(k(s))); if (twice.length) return { problem: 'This subject is in the file twice for ' + twice.join(', ') }
        const archived = list.filter(s => saved.get(k(s)) === false); if (archived.length) return { problem: 'This subject is archived for ' + archived.join(', ') + '. Restore it in the list below' }
        list.forEach(s => inFile.add(k(s))); const fresh = list.filter(s => !saved.has(k(s)))
        return fresh.length ? { value: { subject_name: d.subject_name.replace(/\s+/g, ' '), subject_code: d.subject_code || null, subject_type: d.subject_type, group_name: group, standards: fresh } } : { skip: 'Already saved' }
      }
    },
    save: async list => { const created_by = await me(); check((await supabase.from('school_academic_subjects').insert(list.flatMap(({ standards, ...s }) => standards.map(standard_name => ({ ...s, standard_name, school_id: c.schoolId, academic_year: c.academicYear, is_active: true, created_by }))))).error) },
    after: c.reload,
  }
}

/* ---------- transport ---------- */
type Route = { id: string; route_name: string }
type Bus = { id: string; route_id: string; registration_number: string; capacity: number; driver_person_id: string | null; cleaner_person_id: string | null; status: string }
type Stop = { id: string; route_id: string; stop_name: string }
type Allotment = { student_person_id: string; bus_id: string; status: string }
type Someone = { id: string; name: string; details: Record<string, string> }
type NewRoute = { name: string; start: string; end: string; stops: string[] }
export function routeImport(c: { schoolId: string; routes: Route[]; reload: () => Promise<void> }): ImportSpec<NewRoute> {
  return {
    title: 'Routes', words: ['route', 'routes'], nameKey: 'name', size: 1,
    columns: [{ key: 'name', label: 'Route name', required: true, max: 120, example: 'Route 1, North' }, { key: 'start', label: 'Starting point', required: true, max: 120, example: 'Bus stand' }, { key: 'end', label: 'End point', hint: 'Empty means School', max: 120, example: 'School' }, { key: 'stops', label: 'Stops', hint: 'In the order of the trip, with a comma between them. Times are set on the page afterwards', max: 4000, example: 'Main road, Market, Temple' }],
    open: () => {
      const saved = new Set(c.routes.map(r => plain(r.route_name))), inFile = new Set<string>()
      return d => {
        const k = plain(d.name), stops = d.stops.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean), long = stops.find(s => s.length > 120)
        if (inFile.has(k)) return { problem: 'This route is in the file twice' }
        if (long) return { problem: 'A stop name is longer than 120 characters' }
        inFile.add(k); return saved.has(k) ? { skip: 'Already saved' } : { value: { name: d.name, start: d.start, end: d.end || 'School', stops } }
      }
    },
    save: async list => {
      for (const r of list) {
        const { data, error } = await supabase.from('school_transport_routes').insert({ school_id: c.schoolId, route_name: r.name, start_point: r.start, end_point: r.end }).select('id').single(); check(error)
        if (!r.stops.length) continue
        const { error: failed } = await supabase.from('school_transport_stops').insert(r.stops.map((stop_name, i) => ({ school_id: c.schoolId, route_id: data!.id, stop_name, stop_order: i + 1 })))
        if (failed) { await supabase.from('school_transport_routes').delete().eq('school_id', c.schoolId).eq('id', data!.id); check(failed) }
      }
    },
    after: c.reload, next: 'Open a route to set the stop times and their place on the map.',
  }
}

type NewBus = Omit<Bus, 'id'> & { bus_number: string | null }
export function busImport(c: { schoolId: string; routes: Route[]; buses: Bus[]; drivers: Someone[]; cleaners: Someone[]; reload: () => Promise<void> }): ImportSpec<NewBus> {
  const label = (p: Someone) => p.name + ' (' + p.id + ')', registration = (v: string) => v.toUpperCase().replace(/\s+/g, ' ').trim(), same = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return {
    title: 'Buses', words: ['bus', 'buses'], nameKey: 'number',
    columns: [{ key: 'number', label: 'Registration number', required: true, max: 20, example: 'TN 38 AB 1234' }, { key: 'bus_number', label: 'Bus number', hint: 'The number painted on it', max: 20, example: '12' }, { key: 'route', label: 'Route', required: true, options: c.routes.map(r => r.route_name) }, { key: 'capacity', label: 'Seats', required: true, kind: 'whole', max: 100, example: '40' }, { key: 'driver', label: 'Driver', options: c.drivers.map(label) }, { key: 'cleaner', label: 'Cleaner', options: c.cleaners.map(label) }],
    open: () => {
      const saved = new Set(c.buses.map(b => same(b.registration_number))), inFile = new Set<string>(), busy = new Map(c.buses.filter(b => b.status === 'active').flatMap(b => [b.driver_person_id, b.cleaner_person_id].filter((p): p is string => !!p).map(p => [p, b.registration_number] as [string, string])))
      return d => {
        const k = same(d.number), driver = c.drivers.find(p => label(p) === d.driver)?.id || null, cleaner = c.cleaners.find(p => label(p) === d.cleaner)?.id || null
        if (inFile.has(k)) return { problem: 'This bus is in the file twice' }
        inFile.add(k); if (saved.has(k)) return { skip: 'Already saved' }
        if (Number(d.capacity) < 1) return { problem: 'Seats must be 1 to 100' }
        for (const [who, id] of [[d.driver, driver], [d.cleaner, cleaner]] as const) if (id && busy.has(id)) return { problem: who + ' already works on ' + busy.get(id) }
        for (const id of [driver, cleaner]) if (id) busy.set(id, registration(d.number))
        return { value: { route_id: c.routes.find(r => r.route_name === d.route)!.id, registration_number: registration(d.number), bus_number: d.bus_number || null, capacity: Number(d.capacity), driver_person_id: driver, cleaner_person_id: cleaner, status: 'active' } }
      }
    },
    save: async list => check((await supabase.from('school_transport_buses').insert(list.map(b => ({ ...b, school_id: c.schoolId })))).error),
    after: c.reload,
  }
}

type NewAllotment = { student_person_id: string; route_id: string; bus_id: string; pickup_stop_id: string | null; monthly_fee: number }
export function busStudentImport(c: { schoolId: string; students: Someone[]; buses: Bus[]; stops: Stop[]; allotments: Allotment[]; reload: () => Promise<void> }): ImportSpec<NewAllotment> {
  const buses = c.buses.filter(b => b.status === 'active')
  return {
    title: 'Bus students', words: ['bus student', 'bus students'], nameKey: 'student',
    columns: [{ key: 'student', label: 'Admission number', required: true, hint: 'As shown in the student record' }, { key: 'bus', label: 'Bus', required: true, hint: 'Registration number', options: buses.map(b => b.registration_number) }, { key: 'stop', label: 'Stop', hint: 'A stop on the route of this bus' }, { key: 'fee', label: 'Monthly fee', kind: 'number', example: '800' }],
    open: () => {
      const ids = new Map([...c.students.filter(s => s.details.admission_number).map(s => [plain(s.details.admission_number), s] as const), ...c.students.map(s => [plain(s.id), s] as const)]), now = new Map(c.allotments.filter(a => a.status === 'active').map(a => [a.student_person_id, a.bus_id])), inFile = new Set<string>()
      const used = new Map(c.buses.map(b => [b.id, c.allotments.filter(a => a.bus_id === b.id && a.status === 'active').length]))
      return d => {
        const s = ids.get(plain(d.student)), bus = buses.find(b => b.registration_number === d.bus)!, stops = c.stops.filter(x => x.route_id === bus.route_id), stop = d.stop ? pickOption(stops.map(x => x.stop_name), d.stop) : ''
        if (!s) return { problem: 'No student has this admission number' }
        if (inFile.has(s.id)) return { problem: s.name + ' is in the file twice' }
        inFile.add(s.id)
        if (now.has(s.id)) return now.get(s.id) === bus.id ? { skip: 'Already saved' } : { problem: s.name + ' already travels on ' + c.buses.find(b => b.id === now.get(s.id))?.registration_number + '. Use Allot students to move them' }
        if (stop === undefined) return { problem: '"' + d.stop + '" is not a stop of this bus' + (stops.length ? '. Its stops are ' + stops.map(x => x.stop_name).join(', ') : '') }
        if (used.get(bus.id)! >= bus.capacity) return { problem: bus.registration_number + ' has only ' + bus.capacity + ' seats' }
        used.set(bus.id, used.get(bus.id)! + 1)
        return { value: { student_person_id: s.id, route_id: bus.route_id, bus_id: bus.id, pickup_stop_id: stops.find(x => x.stop_name === stop)?.id || null, monthly_fee: Number(d.fee || 0) } }
      }
    },
    // a student who left the bus earlier still has a row, which becomes active again
    save: async list => check((await supabase.from('school_transport_allotments').upsert(list.map(a => ({ ...a, school_id: c.schoolId, status: 'active', updated_at: new Date().toISOString() })), { onConflict: 'school_id,student_person_id' })).error),
    after: c.reload,
  }
}
