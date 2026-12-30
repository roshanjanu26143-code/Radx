// Reading a filled template: values, checks, duplicates and saving in groups. Run: npm run test:import
import assert from 'node:assert/strict'
import { buildTemplate, pickStandards, readDate, readPhone, readRows, saveRows, type Row } from '../src/features/excel-import/sheet'
import { columnsOf, personCheck } from '../src/features/excel-import/people'
import { busImport, busStudentImport, feeImport, subjectImport } from '../src/features/excel-import/others'
import { rollNumbers } from '../src/features/peoples/rolls'
import type { Person } from '../src/features/peoples/types'

const same = (a: unknown, b: unknown, what: string) => { assert.deepEqual(a, b, what); console.log('ok  ' + what) }
const standards = ['LKG', 'UKG', ...Array.from({ length: 12 }, (_, i) => 'Standard ' + (i + 1))], rows = standards.map(name => ({ name, sections: ['A', 'B'], ...(/1[12]$/.test(name) ? { groups: ['BIO-MAT'], groupSections: { 'BIO-MAT': ['BIO-MAT-A'] } } : {}) }))
const c = { isAdmin: true, academicYear: '2026-27', nextYear: null, standards: rows }

same(['25-08-2015', '5/8/2015', '2015-08-25', '42241', '31-02-2015', '2015', 'soon', '08-25-2015'].map(readDate), ['2015-08-25', '2015-08-05', '2015-08-25', '2015-08-25', '', '', '', ''], 'dates as typed and as Excel stores them')
same(['9876543210', '+91 98765 43210', '09876543210', '12345', '1234567890'].map(readPhone), ['+919876543210', '+919876543210', '+919876543210', '', ''], 'mobile numbers')
same(pickStandards(standards, '6-8, 1, LKG'), ['LKG', 'Standard 1', 'Standard 6', 'Standard 7', 'Standard 8'], 'several standards in one cell')
same([(pickStandards(standards, 'All') as string[]).length, pickStandards(standards, '6-15')], [14, { problem: '"6-15" is not a standard of this school' }], 'all standards, and one that does not exist')

const cols = columnsOf('Student', c), head = cols.map(x => x.label + (x.required ? ' *' : '')), line = (v: Record<string, string>) => cols.map(x => v[x.key] || '')
const good = { name: 'Asha Kumar', dob: '25-08-2015', gender: 'female', joining_standard: '5', section: 'a', father_phone: '9.87654321E9', address_line_1: '1 North St', town_city: 'Ambur' }
const saved: Person[] = [{ id: 'ADM-1', type: 'Student', name: 'Old Student', details: { dob: '2014-01-01' } }]
const read = (...list: Record<string, string>[]) => readRows([['Students of our school'], head, ...list.map(line)], cols, 'name', personCheck('Student', saved, c))
const [a] = read(good), v = (a.result as { value: { details: Record<string, string> } }).value
same([a.row, v.details.gender, v.details.joining_standard, v.details.section, v.details.father_phone, v.details.primary_contact, v.details.academic_year, v.details.dob], [3, 'Female', 'Standard 5', 'A', '+919876543210', 'Father', '2026-27', '2015-08-25'], 'a student row becomes the same record as the form')
const problem = (x: Record<string, string>) => (read({ ...good, ...x })[0].result as { problem?: string }).problem || ''
assert.match(problem({ father_phone: '' }), /mobile number/); assert.match(problem({ joining_standard: '11' }), /Academic group/); assert.match(problem({ section: 'Z' }), /no section "Z"/); assert.match(problem({ dob: '2999-01-01', name: '' }), /Name is empty/); assert.match(problem({ primary_contact: 'Mother' }), /primary contact/); assert.match(problem({ admission_number: 'adm-1' }), /belongs to Old Student/); assert.match(problem({ dob: '01-01-2099' }), /future/); console.log('ok  wrong rows say what to correct')
same((read({ ...good, joining_standard: '12', academic_group: 'bio-mat', section: 'A' })[0].result as { value: { details: Record<string, string> } }).value.details.section, 'BIO-MAT-A', 'a group section by its short name')
same(read({ ...good, name: 'old  student', dob: '01-01-2014' })[0].result, { skip: 'Already saved' }, 'a saved student is skipped')
assert.match((read(good, good)[1].result as { problem: string }).problem, /twice/); console.log('ok  the same student twice in one file')
assert.throws(() => readRows([['Name', 'Colour'], ['x', 'red']], cols, 'name', () => ({ skip: '' })), /does not match the template.*Date of birth/); assert.throws(() => read(), /no filled rows/); console.log('ok  another file and an empty file are refused')
same(columnsOf('Student', { ...c, isAdmin: false }).some(x => x.key === 'section'), false, 'only the Admin template has sections')
for (const kind of ['Teacher', 'Staff', 'Driver & Cleaner'] as const) assert(!columnsOf(kind, c).some(x => /password|email/i.test(x.label))); console.log('ok  no passwords in Excel')
same([...rollNumbers([['b', 'Bala'], ['a', 'Asha']].map(([id, name]) => ({ id, name, type: 'Student', details: { joining_standard: 'Standard 5', section: 'A' } })), 'Standard 5', 'A', '2026-27', '2026-27')], [['a', '260501'], ['b', '260502']], 'roll numbers in A–Z order')

const done = async () => {}, sub = await subjectImport({ schoolId: 'S', academicYear: '2026-27', standards, groups: ['BIO-MAT'], categories: ['Core'], subjects: [{ standard_name: 'Standard 6', subject_name: 'Maths', group_name: '', is_active: true }], reload: done }).open()
same([sub({ subject_name: 'maths', subject_type: 'Core', standards: '6-7', group_name: '', subject_code: '' }), sub({ subject_name: 'X', subject_type: 'Core', standards: '6', group_name: 'BIO-MAT', subject_code: '' })], [{ value: { subject_name: 'maths', subject_code: null, subject_type: 'Core', group_name: '', standards: ['Standard 7'] } }, { problem: 'A group is only for Standards 11 and 12' }], 'subjects are added only where they are missing')
const fee = await feeImport({ schoolId: 'S', years: ['2026-27'], standards, fees: [], reload: done }).open(), f = { fee_name: 'Tuition', standards: '1', amount: '500', due_date: '', academic_year: '', notes: '' }
assert('value' in fee(f) && 'problem' in fee({ ...f, fee_name: 'tuition' }) && 'problem' in fee({ ...f, fee_name: 'Y', amount: '0' })); console.log('ok  fees')
const route = { id: 'r', route_name: 'North' }, person = { id: 'D1', name: 'Ravi', details: {} }, bus = await busImport({ schoolId: 'S', routes: [route], buses: [], drivers: [person], cleaners: [], reload: done }).open(), b = { number: 'tn 1', bus_number: '', route: 'North', capacity: '40', driver: 'Ravi (D1)', cleaner: '' }
assert('value' in bus(b)); assert.match((bus({ ...b, number: 'TN 2' }) as { problem: string }).problem, /already works on TN 1/); console.log('ok  a driver has one bus')
const small = { id: 'b', route_id: 'r', registration_number: 'TN 1', capacity: 1, driver_person_id: null, cleaner_person_id: null, status: 'active' }, seat = await busStudentImport({ schoolId: 'S', students: [{ ...person, id: 'A1' }, { ...person, id: 'A2' }], buses: [small], stops: [], allotments: [], reload: done }).open(), z = { student: 'a1', bus: 'TN 1', stop: '', fee: '' }
assert('value' in seat(z)); assert.match((seat({ ...z, student: 'A2' }) as { problem: string }).problem, /only 1 seats/); console.log('ok  a bus is not filled beyond its seats')

const list = Array.from({ length: 10 }, (_, i) => ({ row: i + 2, name: 'n' + i, result: { value: i } })) as Row<number>[], stored: number[] = []
const one = await saveRows(list, 4, async x => { if (x.includes(5)) throw new Error('bad'); stored.push(...x) }, () => {}); same([one.created, one.failed.map(x => x.row), one.stopped, stored.length], [9, [7], '', 9], 'one refused row does not hold back the others')
let calls = 0; const two = await saveRows(list, 4, async () => { if (++calls > 1) throw new Error('TypeError: Failed to fetch') }, () => {}); same([two.created, calls, /connection was lost/.test(two.stopped)], [4, 2, true], 'nothing is sent twice after a lost connection')
calls = 0; const full = await saveRows(list, 4, async () => { calls++; throw new Error('Plan limit') }, () => {}); same([full.created, calls, full.stopped], [0, 4, 'Plan limit'], 'a plan limit stops the import')
assert((await buildTemplate('Students', cols).arrayBuffer()).byteLength > 1000); console.log('All import checks passed')
