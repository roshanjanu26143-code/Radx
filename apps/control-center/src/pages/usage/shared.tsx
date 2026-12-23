import { useState } from 'react'
import { Download } from 'lucide-react'
import { api } from '../../lib/api'
import { fmtDate, todayIST } from '../../lib/format'
import { printInvoice, type Invoice } from '../../lib/invoice'
import { ActionDialog, Badge } from '../../components/ui'
import { Field, GB, money, MoneyInput, toast } from '../subscriptions/shared'

export const USAGE = '/p/acadamix/usage'
export type Step = 0 | 1 | 2 | 3 | 4
export type SchoolRow = {
  school_id: string; school_name: string; account_status: string; plan_code: string | null; plan_name: string | null; subscription_status: string | null; enforcement: string | null; unlimited: boolean
  allocated_bytes: number | null; extra_bytes: number; fixed_limit: boolean; included_bytes: number | null; used_bytes: number; images_count: number | null; images_bytes: number | null; files_count: number | null; files_bytes: number | null
  additional_bytes: number; percent: number | null; alert_step: Step; limit_reached_at: string | null; last_sync_at: string | null; data_rows: number | null; data_bytes_estimate: number | null; pending_request_bytes: number | null
  price_paise?: number; charge_paise?: number; outstanding_paise?: number; billing_status?: string; negotiated?: boolean; month?: Month; email?: string | null; phone?: string | null
}
export type Month = { month: string; through: string; days: number; days_not_measured: number; average_bytes: number; included_bytes: number | null; not_billed_over_limit_bytes: number; additional_gb: number; price_paise: number; minimum_applied: boolean; amount_paise: number; cycle: string; invoice_no?: string | null }
export type Payment = { id: string; reference: string; provider: string; method: string | null; amount_paise: number; refunded_paise: number; status: string; received_on: string }
export type Bill = {
  id: string; school_id: string; school_name: string; invoice_no: string; issued_at: string; period_start: string; period_end: string; due_date: string; previous_balance_paise: number; subtotal_paise: number; discount_paise: number; tax_paise: number
  total_paise: number; credited_paise: number; paid_paise: number; outstanding_paise: number; status: string; is_overdue: boolean; paid_on: string | null; reminders_sent: number; last_reminder_at: string | null; automatic: boolean; document: Invoice; credit_notes: Invoice[]; payments: Payment[]
}
export type StorageRequest = { id: string; token: string; school_id: string; school_name: string; extra_bytes: number; quoted_paise: number | null; status: string; created_at: string; reviewed_at: string | null; reviewer_note: string | null; platform_request_id: string | null; note: string | null }

/** Storage is always shown in GB here, because it is sold in GB. Small amounts keep enough digits to be useful. */
export const gb = (bytes: number | null | undefined) => {
  if (bytes === null || bytes === undefined) return '—'
  const v = Number(bytes) / GB
  if (v > 0 && v < 0.01) return `${(Number(bytes) / 1048576).toFixed(1)} MB`
  return `${v.toLocaleString('en-IN', { maximumFractionDigits: v < 10 ? 2 : 1 })} GB`
}
export const monthName = (m: string) => new Date(`${m.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const usageAction = (action: string, params: Record<string, unknown>, reason: string) => api('usage.action', { p_action: action, p_params: params, p_reason: reason })

const BILL: Record<string, [string, string]> = { paid: ['active', 'Paid'], pending: ['pending', 'Pending'], overdue: ['expired', 'Overdue'], partially_paid: ['pending', 'Partially paid'], waived: ['disabled', 'Waived'], none: ['disabled', 'No invoice'] }
export const BillBadge = ({ value, overdue }: { value: string; overdue?: boolean }) => <Badge value={overdue ? 'expired' : BILL[value]?.[0]} label={(BILL[value]?.[1] ?? value) + (overdue && value === 'partially_paid' ? ', overdue' : '')} />
export const STEP = [['good', 'Normal'], ['info', 'Getting full'], ['warn', 'High usage'], ['bad', 'Critical'], ['bad', 'Limit reached']] as const

/** Colour follows the alert steps set in Pricing and alerts, and the state is always written as text too. */
export function UsageBar({ row }: { row: Pick<SchoolRow, 'percent' | 'alert_step' | 'unlimited'> }) {
  if (row.percent === null) return <div className="ubar-text"><span>{row.unlimited ? 'Unlimited' : 'No limit set'}</span></div>
  const [tone, label] = STEP[row.alert_step] ?? STEP[0]
  return <div><div className="ubar" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, row.percent)}><i className={tone} style={{ width: `${Math.min(100, row.percent)}%` }} /></div>
    <div className="ubar-text"><span>{row.percent}% used</span><b className={`tone-${tone}`}>{label}</b></div></div>
}
export function PdfButton({ doc }: { doc: Invoice }) {
  return <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); printInvoice(doc) }} title="Opens the print window. Choose Save as PDF."><Download size={13} />PDF</button>
}

export type Row = { bill: Bill; kind: 'payment' | 'link' | 'credit_note' | 'discount' | 'waive' | 'remind' }
const TITLE = { payment: 'Record a payment', link: 'Use a received payment', credit_note: 'Issue a credit note', discount: 'Approve a discount', waive: 'Waive the amount due', remind: 'Send a payment reminder' }
/** Every change to a bill. The database checks the amounts again; a bill becomes paid only when payments cover it. */
export function BillDialog({ row, unlinked = [], onClose, done }: { row: Row; unlinked?: { id: string; reference: string; amount_paise: number }[]; onClose: () => void; done: () => void }) {
  const { bill: b, kind } = row
  const [amount, setAmount] = useState<number | null>(kind === 'payment' ? b.outstanding_paise : null), [reference, setReference] = useState(''), [method, setMethod] = useState('bank transfer'), [on, setOn] = useState(todayIST()), [confirmed, setConfirmed] = useState(false), [payment, setPayment] = useState(unlinked[0]?.id ?? '')
  const withAmount = kind === 'payment' || kind === 'credit_note' || kind === 'discount'
  const run = async (reason: string) => {
    if (kind === 'payment') await usageAction('record_payment', { bill_id: b.id, amount_paise: amount, reference, method, received_on: on, confirmed }, reason)
    else if (kind === 'link') await usageAction('link_payment', { bill_id: b.id, payment_id: payment }, reason)
    else await usageAction(kind, { bill_id: b.id, ...(withAmount ? { amount_paise: amount } : {}) }, reason)
    toast(`${TITLE[kind]}: ${b.invoice_no}`); done()
  }
  return <ActionDialog title={TITLE[kind]} confirmLabel={kind === 'remind' ? 'Send reminder' : 'Save'} danger={kind === 'waive'} onClose={onClose} onConfirm={run}
    description={<>{b.school_name}, invoice {b.invoice_no}. Still due: <b>{money(b.outstanding_paise)}</b>, by {fmtDate(b.due_date)}.{kind === 'waive' && ' A credit note is issued for this amount. It is not counted as money received.'}{kind === 'remind' && ' The school Admin sees it in Acadamix.'}</>}>
    {withAmount && <Field label="Amount"><MoneyInput label="Amount" value={amount} onChange={setAmount} /></Field>}
    {kind === 'link' && <Field label="Payment"><select value={payment} onChange={(e) => setPayment(e.target.value)}>{unlinked.map((p) => <option key={p.id} value={p.id}>{p.reference}, {money(p.amount_paise)}</option>)}</select></Field>}
    {kind === 'payment' && <><Field label="Reference number" hint="Bank reference (UTR), cheque number or receipt number"><input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <div className="grid-2"><Field label="Paid by"><select value={method} onChange={(e) => setMethod(e.target.value)}>{['bank transfer', 'UPI', 'cheque', 'cash'].map((m) => <option key={m}>{m}</option>)}</select></Field><Field label="Received on"><input type="date" max={todayIST()} value={on} onChange={(e) => setOn(e.target.value)} /></Field></div>
      <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I checked that this money has reached RADX</label></>}
  </ActionDialog>
}
