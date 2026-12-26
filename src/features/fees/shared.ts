import { supabase } from '../../lib/supabase'
import { pageAll } from '../../lib/pageAll'
import { readDetails, type Person } from '../peoples/types'

export const ALL = 'All Standards'
export const METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Card', 'Cheque']
export type Structure = { id: string; academic_year: string; standard_name: string; fee_name: string; amount: number; due_date: string | null; is_active: boolean; notes: string | null }
export type Payment = { id: string; fee_structure_id: string; student_person_id: string; academic_year: string; receipt_number: string; paid_amount: number; payment_method: string; transaction_reference: string | null; paid_on: string; notes: string | null; receipt_id: string | null }
export type Line = { fee_structure_id: string; fee_name: string; fee_amount: number; due_before: number; discount: number; payable: number; paid: number; balance: number }
export type Receipt = {
  id: string; receipt_number: string; academic_year: string; student_person_id: string; fee_total: number; discount_total: number; paid_total: number; balance_after: number
  payment_method: string; transaction_reference: string | null; paid_on: string; notes: string | null; cashier_name: string; created_at: string
  snapshot: { student: { id: string; name: string; admission_number: string; standard: string; section: string }; parent: { name: string; phone: string; relationship: string }; lines: Line[]; discount: { reason: string; recommended_by: string; recommended_by_id: string; approved_at: string } | null }
}
export type Discount = { id: string; receipt_id: string; fee_structure_id: string; student_person_id: string; original_amount: number; discount_amount: number; reason: string; recommended_by_name: string; status: 'approved' | 'revoked'; approved_at: string; revoked_at: string | null; revoke_reason: string | null }
export type Signature = { signer_role: 'cashier' | 'recommender'; signer_name: string; image: string; signed_at: string }
export type StaffName = { id: string; name: string; type: string }
export type FeeData = { structures: Structure[]; payments: Payment[]; receipts: Receipt[]; discounts: Discount[]; students: Person[]; staff: StaffName[]
  /** the academic years that are set up, and the class each student had in finished years */
  years: Record<string, string>; classes: Map<string, Record<string, string>> }

export const money = (n: number) => '₹' + new Intl.NumberFormat('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n || 0)
/** Rupees in paise, so that sums never drift. */
export const cents = (v: number | string) => Math.round(Number(v || 0) * 100)
export const standardOf = (s?: Person) => s?.details.joining_standard || ''
export const admissionNo = (s: Person) => s.details.admission_number || s.id

export async function loadFees(schoolId: string): Promise<FeeData> {
  const all = <T,>(table: string, columns: string, order: string) => pageAll<T>((a, b) => supabase.from(table).select(columns).eq('school_id', schoolId).order(order, { ascending: false }).order('id').range(a, b))
  const [structures, payments, receipts, discounts, people] = await Promise.all([
    all<Structure>('school_fee_structures', 'id,academic_year,standard_name,fee_name,amount,due_date,is_active,notes', 'created_at'),
    all<Payment>('school_fee_payments', 'id,fee_structure_id,student_person_id,academic_year,receipt_number,paid_amount,payment_method,transaction_reference,paid_on,notes,receipt_id', 'paid_on'),
    all<Receipt>('school_fee_receipts', 'id,receipt_number,academic_year,student_person_id,fee_total,discount_total,paid_total,balance_after,payment_method,transaction_reference,paid_on,notes,cashier_name,created_at,snapshot', 'created_at'),
    all<Discount>('school_fee_discounts', 'id,receipt_id,fee_structure_id,student_person_id,original_amount,discount_amount,reason,recommended_by_name,status,approved_at,revoked_at,revoke_reason', 'approved_at'),
    supabase.rpc('get_fee_people', { p_school_id: schoolId }),
  ])
  if (people.error) throw new Error(people.error.message)
  const list = people.data as { students: { id: string; name: string; details: Record<string, string>; classes?: Record<string, string> | null }[]; staff: StaffName[]; years?: Record<string, string> }
  const num = <T,>(rows: T[], ...keys: (keyof T)[]) => rows.map(r => ({ ...r, ...Object.fromEntries(keys.map(k => [k, Number(r[k])])) }))
  return { structures: num(structures, 'amount'), payments: num(payments, 'paid_amount'), receipts: num(receipts, 'fee_total', 'discount_total', 'paid_total', 'balance_after'), discounts: num(discounts, 'original_amount', 'discount_amount'), staff: list.staff, years: list.years || {}, classes: new Map(list.students.filter(s => s.classes).map(s => [s.id, s.classes!])), students: list.students.map(s => ({ id: s.id, name: s.name, type: 'Student', details: readDetails(s.details) })) }
}

export type Due = { fee: Structure; student: Person; paid: number; discount: number; due: number }
const LEFT = ['inactive', 'archived', 'deleted', 'transferred', 'left', 'withdrawn', 'alumni', 'graduated', 'resigned']
/** The student with the class that the fees of this year belong to, or null when none of them do. The same rule as private.ay_fee_applies. */
function inYear(s: Person, year: string, d: Pick<FeeData, 'years' | 'classes'>): Person | null {
  const state = d.years[year], own = s.details.academic_year || ''
  if (state === 'archived') { const c = d.classes.get(s.id)?.[year]; return c === undefined ? null : c === standardOf(s) ? s : { ...s, details: { ...s.details, joining_standard: c, section: '' } } }
  if (state && (own > year || state === 'upcoming' && own !== year || own < year && LEFT.includes((s.details.status || '').trim().toLowerCase()))) return null
  return s
}
/** Every active fee of every student with what was paid and waived. The same rule is applied by the server when money is collected. */
export function duesOf(d: Pick<FeeData, 'structures' | 'payments' | 'discounts' | 'students' | 'years' | 'classes'>): Due[] {
  const paid = new Map<string, number>(), waived = new Map<string, number>(), add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) || 0) + cents(v))
  for (const p of d.payments) add(paid, p.fee_structure_id + '|' + p.student_person_id, p.paid_amount)
  for (const x of d.discounts) if (x.status === 'approved') add(waived, x.fee_structure_id + '|' + x.student_person_id, x.discount_amount)
  const active = d.structures.filter(f => f.is_active), groups = new Map<string, Map<string, Person[]>>()
  for (const year of new Set(active.map(f => f.academic_year))) {
    const by = new Map<string, Person[]>([[ALL, []]]), put = (k: string, s: Person) => { const l = by.get(k); if (l) l.push(s); else by.set(k, [s]) }
    for (const s of d.students) { const x = inYear(s, year, d); if (x) { put(ALL, x); put(standardOf(x), x) } }
    groups.set(year, by)
  }
  return active.flatMap(fee => (groups.get(fee.academic_year)!.get(fee.standard_name) || []).map(student => {
    const k = fee.id + '|' + student.id, p = paid.get(k) || 0, w = waived.get(k) || 0
    return { fee, student, paid: p / 100, discount: w / 100, due: Math.max(0, cents(fee.amount) - p - w) / 100 }
  }))
}

/** Payments recorded before receipts existed, shown in the same list. */
export type Entry = { id: string; number: string; date: string; year: string; student: string; studentId: string; standard: string; section: string; method: string; paid: number; discount: number; receipt: Receipt | null; payment: Payment | null }
export function entriesOf(d: FeeData): Entry[] {
  const people = new Map(d.students.map(s => [s.id, s]))
  return [
    ...d.receipts.map(r => ({ id: r.id, number: r.receipt_number, date: r.paid_on, year: r.academic_year, student: r.snapshot.student.name, studentId: r.student_person_id, standard: r.snapshot.student.standard, section: r.snapshot.student.section, method: r.payment_method, paid: r.paid_total, discount: r.discount_total, receipt: r, payment: null })),
    ...d.payments.filter(p => !p.receipt_id).map(p => { const s = people.get(p.student_person_id); return { id: p.id, number: p.receipt_number, date: p.paid_on, year: p.academic_year, student: s?.name || p.student_person_id, studentId: p.student_person_id, standard: standardOf(s), section: s?.details.section || '', method: p.payment_method, paid: p.paid_amount, discount: 0, receipt: null, payment: p } }),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, undefined, { numeric: true }))
}
