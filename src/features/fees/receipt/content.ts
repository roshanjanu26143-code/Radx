import type { SchoolIdentity } from '../../documents'
import { className, day } from '../../exams/shared'
import type { Entry, Signature, Structure } from '../shared'
import type { ReceiptSettings } from './settings'

/** Everything a receipt can say, taken from the saved payment. Nothing is calculated here except the total of one receipt's lines, which the server saved. */
export type ReceiptContent = {
  number: string; sample?: boolean
  school: { id: string; name: string; address: string; contact: string; logo: string | null; logoRatio: number }
  student: string; admissionNo: string; classSection: string; parent: string; academicYear: string
  paidOn: string; recordedOn: string; method: string; reference: string; notes: string; receivedBy: string; signature: string | null
  lines: { name: string; due: number | null; discount: number; payable: number | null; paid: number; balance: number | null }[]
  due: number | null; discount: number; paid: number; balance: number | null
  approval: { reason: string; by: string; signature: string | null } | null
}
const IST = 'Asia/Kolkata'
const time = (t: string) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: IST })
const dateOf = (t: string) => new Date(t).toLocaleDateString('en-CA', { timeZone: IST })

export function receiptContent(e: Entry, signatures: Signature[], fee: Structure | undefined, school: SchoolIdentity, s: ReceiptSettings): ReceiptContent {
  const r = e.receipt, snap = r?.snapshot, sign = (role: Signature['signer_role']) => signatures.find(x => x.signer_role === role)?.image || null
  const sameDay = r && dateOf(r.created_at) === r.paid_on
  return {
    number: e.number,
    school: { id: school.schoolId, name: s.schoolName.trim() || school.name, address: s.address.trim() || school.address, contact: school.contact.replace(/\s{2,}/g, ' · '), logo: school.logo, logoRatio: school.logoRatio },
    student: e.student, admissionNo: snap?.student.admission_number || e.studentId, classSection: className(e.standard, e.section), academicYear: e.year,
    parent: snap ? [snap.parent.name, snap.parent.relationship && '(' + snap.parent.relationship + ')'].filter(Boolean).join(' ') : '',
    // the time is known only when the payment was entered on the day it was made
    paidOn: day(e.date) + (sameDay ? ', ' + time(r.created_at) : ''), recordedOn: r && !sameDay ? day(dateOf(r.created_at)) + ', ' + time(r.created_at) : '',
    method: e.method, reference: (r ? r.transaction_reference : e.payment?.transaction_reference) || '', notes: (r ? r.notes : e.payment?.notes) || '',
    receivedBy: r?.cashier_name || '', signature: sign('cashier'),
    lines: snap ? snap.lines.map(l => ({ name: l.fee_name, due: Number(l.due_before), discount: Number(l.discount), payable: Number(l.payable), paid: Number(l.paid), balance: Number(l.balance) }))
      : [{ name: fee?.fee_name || 'Fee', due: null, discount: 0, payable: null, paid: e.paid, balance: null }],
    due: r ? r.fee_total : null, discount: r?.discount_total || 0, paid: e.paid, balance: r ? r.balance_after : null,
    approval: snap?.discount ? { reason: snap.discount.reason, by: snap.discount.recommended_by, signature: sign('recommender') } : null,
  }
}

/** Shown while a school has no payment yet, so that the format can still be set up. It is marked as a sample and cannot be printed. */
export const sampleContent = (school: SchoolIdentity, year: string, s: ReceiptSettings): ReceiptContent => ({
  number: 'SAMPLE', sample: true, school: { id: school.schoolId, name: s.schoolName.trim() || school.name, address: s.address.trim() || school.address, contact: school.contact.replace(/\s{2,}/g, ' · '), logo: school.logo, logoRatio: school.logoRatio },
  student: 'Student name', admissionNo: 'Admission number', classSection: 'Standard and section', parent: 'Parent name', academicYear: year, paidOn: 'Date and time', recordedOn: '', method: 'Payment method', reference: 'Reference number', notes: '', receivedBy: 'Staff name', signature: null,
  lines: [{ name: 'First fee', due: 10000, discount: 500, payable: 9500, paid: 9500, balance: 0 }, { name: 'Second fee', due: 2000, discount: 0, payable: 2000, paid: 1000, balance: 1000 }],
  due: 12000, discount: 500, paid: 10500, balance: 1000, approval: { reason: 'Reason for the discount', by: 'Staff name', signature: null },
})
