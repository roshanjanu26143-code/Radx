import { supabase } from '../../lib/supabase'
import type { Block, SchoolDoc } from '../documents'
import { className, day } from '../exams/shared'
import { money, type Entry, type Signature, type Structure } from './shared'

const stamp = (t: string) => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
export async function loadSignatures(schoolId: string, receiptId: string): Promise<Signature[]> {
  const { data, error } = await supabase.from('school_fee_signatures').select('signer_role,signer_name,image,signed_at').eq('school_id', schoolId).eq('receipt_id', receiptId)
  if (error) throw new Error(error.message)
  return data as Signature[]
}

/** The receipt exactly as it was saved. Later changes of the student or the fee do not alter it. */
export function receiptDoc(e: Entry, signatures: Signature[], fee?: Structure): SchoolDoc {
  const r = e.receipt, blocks: Block[] = []
  if (r) {
    const s = r.snapshot, d = s.discount, cashier = signatures.find(x => x.signer_role === 'cashier'), staff = signatures.find(x => x.signer_role === 'recommender')
    blocks.push(
      { kind: 'facts', items: [['Receipt number', r.receipt_number], ['Collection date', day(r.paid_on)], ['Academic year', r.academic_year], ['Student', s.student.name], ['Admission number', s.student.admission_number], ['Standard and section', className(s.student.standard, s.student.section)], ['Parent or guardian', [s.parent.name, s.parent.relationship && '(' + s.parent.relationship + ')'].filter(Boolean).join(' ')], ['Contact', s.parent.phone], ['Payment mode', r.payment_method], ['Reference', r.transaction_reference || '']] },
      { kind: 'table', title: 'Fee details', head: ['Fee', 'Pending', 'Discount', 'Payable', 'Paid', 'Balance'], widths: [34, 14, 13, 13, 13, 13], align: ['left', 'right', 'right', 'right', 'right', 'right'], strong: [s.lines.length], rows: [...s.lines.map(l => [l.fee_name, money(l.due_before), money(Number(l.discount)), money(l.payable), money(l.paid), money(l.balance)]), ['Total', money(r.fee_total), money(r.discount_total), money(r.fee_total - r.discount_total), money(r.paid_total), money(r.fee_total - r.discount_total - r.paid_total)]] },
      { kind: 'facts', items: [['Amount paid', money(r.paid_total)], ['Balance of the year', money(r.balance_after)], ['Notes', r.notes || '']] })
    if (d) blocks.push({ kind: 'table', title: 'Discount approval', head: ['Original amount', 'Discount', 'Final payable', 'Reason', 'Recommended by', 'Approved'], widths: [15, 12, 14, 25, 18, 16], align: ['right', 'right', 'right', 'left', 'left', 'left'], rows: [[money(r.fee_total), money(r.discount_total), money(r.fee_total - r.discount_total), d.reason, d.recommended_by + ' (' + d.recommended_by_id + ')', stamp(d.approved_at)]] })
    blocks.push({ kind: 'signatures', items: [
      { role: 'Cashier', name: r.cashier_name, image: cashier?.image, date: day(r.paid_on), note: cashier ? undefined : 'Signature not recorded' },
      ...(d ? [{ role: 'Discount recommended by', name: d.recommended_by, image: staff?.image, date: staff ? stamp(staff.signed_at) : undefined, note: 'Discount ' + money(r.discount_total) + (staff ? '' : ', signature not recorded') }] : []),
    ] })
  } else {
    blocks.push(
      { kind: 'facts', items: [['Receipt number', e.number], ['Collection date', day(e.date)], ['Academic year', e.year], ['Student', e.student], ['Admission number', e.studentId], ['Standard and section', className(e.standard, e.section)], ['Payment mode', e.method], ['Reference', e.payment?.transaction_reference || '']] },
      { kind: 'table', title: 'Fee details', head: ['Fee', 'Fee amount', 'Paid'], widths: [50, 25, 25], align: ['left', 'right', 'right'], strong: [1], rows: [[fee?.fee_name || 'Fee', fee ? money(fee.amount) : '', money(e.paid)], ['Total', '', money(e.paid)]] },
      { kind: 'signatures', items: [{ role: 'Cashier', note: 'Signature not recorded' }] })
  }
  return { title: 'Fee receipt', academicYear: r?.academic_year || e.year, fileName: 'Receipt ' + e.number, orientation: 'portrait', sections: [{ name: 'Receipt', blocks }] }
}
