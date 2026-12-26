import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { fmtDate, todayIST } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Chart } from '../../components/Chart'
import { ActionDialog, Card, DataTable, Empty, ErrorState, Kpi, Note, PageHeader, PageLoading } from '../../components/ui'
import { Field, money, MoneyInput, toast } from '../subscriptions/shared'
import { BillBadge, BillDialog, gb, monthName, PdfButton, USAGE, usageAction, type Bill, type Row } from './shared'

const ACTIONS: [Row['kind'], string][] = [['payment', 'Record payment'], ['link', 'Use received payment'], ['remind', 'Send reminder'], ['discount', 'Approve discount'], ['credit_note', 'Credit note'], ['waive', 'Waive']]
const OWNER_ONLY = ['discount', 'credit_note', 'waive']

export function BillTable({ bills, manage, unlinked, onAction, withSchool }: { bills: Bill[]; manage: boolean; unlinked?: unknown[]; onAction: (r: Row) => void; withSchool?: boolean }) {
  const [open, setOpen] = useState<string | null>(null), { me } = useAuth()
  const owner = me?.role === 'super_owner'
  if (!bills.length) return <Empty title="No storage invoices yet">Invoices are made at the start of each month for schools that used extra storage.</Empty>
  return <div className="table-scroll"><table className="table"><thead><tr><th aria-label="Open" /><th>Invoice</th>{withSchool && <th>School</th>}<th>For</th><th className="num">Total</th><th className="num">Still due</th><th>Due date</th><th>Status</th><th /></tr></thead><tbody>
    {bills.map((b) => { const lines = b.document.lines as { name: string; note?: string; quantity: unknown; rate_paise?: number; average_bytes?: number; included_bytes?: number; additional_gb?: number; amount_paise: number }[]; const isOpen = open === b.id
      return <Fragment key={b.id}><tr className="clickable" onClick={() => setOpen(isOpen ? null : b.id)}><td><button className="link" aria-expanded={isOpen} aria-label={`Details of ${b.invoice_no}`}>{isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></td><td className="nowrap"><b>{b.invoice_no}</b><small className="muted block">{fmtDate(b.issued_at)}</small></td>{withSchool && <td><Link to={`${USAGE}/schools/${b.school_id}`} onClick={(e) => e.stopPropagation()}>{b.school_name}</Link><small className="muted block">{b.school_id}</small></td>}
        <td className="nowrap">{monthName(b.period_start)}{b.period_end.slice(0, 7) !== b.period_start.slice(0, 7) && ` to ${monthName(b.period_end)}`}</td><td className="num">{money(b.total_paise)}</td><td className="num">{money(b.outstanding_paise)}</td><td className="nowrap">{fmtDate(b.due_date)}</td><td><BillBadge value={b.status} overdue={b.is_overdue} /></td><td className="num"><PdfButton doc={b.document} /></td></tr>
        {isOpen && <tr className="bill-open"><td /><td colSpan={withSchool ? 8 : 7}><div className="bill">
          <table className="table"><thead><tr><th>Charge</th><th className="num">Average</th><th className="num">Included</th><th className="num">Additional</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead><tbody>{lines.map((l, i) => <tr key={i}><td>{l.name}</td><td className="num">{gb(l.average_bytes)}</td><td className="num">{gb(l.included_bytes)}</td><td className="num">{l.additional_gb === undefined ? '—' : `${l.additional_gb} GB`}</td><td className="num">{money(l.rate_paise)}</td><td className="num">{money(l.amount_paise)}</td></tr>)}</tbody></table>
          <div className="bill-side"><dl className="calc">{([['Subtotal', money(b.subtotal_paise)], b.discount_paise ? ['Discount', `−${money(b.discount_paise)}`] : null, ['Tax', b.tax_paise ? money(b.tax_paise) : b.document.tax_note], ['Total', money(b.total_paise)], b.credited_paise ? ['Credited', `−${money(b.credited_paise)}`] : null, ['Received', money(b.paid_paise)], ['Balance before this invoice', money(b.previous_balance_paise)]].filter(Boolean) as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            <div><h4>Payments</h4>{b.payments.length ? <ul className="list">{b.payments.map((p) => <li key={p.id}><span>{p.reference}<small className="muted block">{fmtDate(p.received_on)}, {p.method ?? p.provider}{p.refunded_paise ? `, ${money(p.refunded_paise)} refunded` : ''}</small></span><b>{money(p.amount_paise)}</b></li>)}</ul> : <p className="muted small">No payment received.</p>}
              {b.credit_notes.map((c) => <div key={c.invoice_no} className="row-gap mb"><span>{c.invoice_no}, {money(c.total_paise)}</span><PdfButton doc={c} /></div>)}{b.reminders_sent > 0 && <p className="muted small">{b.reminders_sent} reminder{b.reminders_sent === 1 ? '' : 's'} sent, last on {fmtDate(b.last_reminder_at)}.</p>}</div></div>
          {manage && b.outstanding_paise > 0 && <div className="row-gap wrap">{ACTIONS.filter(([k]) => (k !== 'link' || !!unlinked?.length) && (owner || !OWNER_ONLY.includes(k))).map(([k, label]) => <button key={k} className={`btn btn-sm ${k === 'payment' ? 'btn-primary' : ''}`} onClick={() => onAction({ bill: b, kind: k })}>{label}</button>)}</div>}
        </div></td></tr>}</Fragment> })}
  </tbody></table></div>
}

type Revenue = { month: string; billed_paise: number; credited_paise: number; collected_paise: number; cost_paise: number | null }
type Cost = { month: string; category: string; amount_paise: number; note: string }
const signed = (p: number) => (p < 0 ? `−${money(-p)}` : money(p))

export function StorageInvoices() {
  const { can } = useAuth(), manage = can('billing.manage')
  const { data: d, error, loading, reload } = useApi<{ bills: Bill[]; revenue: Revenue[]; costs: Cost[] }>('usage.billing')
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [row, setRow] = useState<Row | null>(null), [by, setBy] = useState<'month' | 'year'>('month'), [cost, setCost] = useState(false), [shown, setShown] = useState(25)
  const bills = useMemo(() => (d?.bills ?? []).filter((b) => (!status || (status === 'overdue' ? b.is_overdue : b.status === status)) && `${b.invoice_no} ${b.school_name} ${b.school_id}`.toLowerCase().includes(q.trim().toLowerCase())), [d, q, status])
  const report = useMemo(() => {
    const m = new Map<string, Revenue>()
    for (const r of d?.revenue ?? []) { const k = by === 'month' ? r.month : r.month.slice(0, 4), x = m.get(k)
      m.set(k, x ? { month: k, billed_paise: x.billed_paise + r.billed_paise, credited_paise: x.credited_paise + r.credited_paise, collected_paise: x.collected_paise + r.collected_paise, cost_paise: x.cost_paise === null && r.cost_paise === null ? null : (x.cost_paise ?? 0) + (r.cost_paise ?? 0) } : { ...r, month: k }) }
    return [...m.values()].slice(by === 'month' ? -12 : -3)
  }, [d, by])
  const sum = (f: (b: Bill) => number) => (d?.bills ?? []).reduce((n, b) => n + f(b), 0), costs = report.filter((r) => r.cost_paise !== null)
  const label = (m: string) => (m.length === 4 ? m : monthName(m))
  return <>
    <PageHeader title="Storage invoices and revenue" description="An invoice shows as paid only when recorded payments cover it." />
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && <>
      <div className="kpis"><Kpi label="Invoiced" value={money(sum((b) => b.total_paise))} hint={`${d.bills.length} invoices`} /><Kpi label="Received" value={money(sum((b) => b.paid_paise))} /><Kpi label="Outstanding" value={money(sum((b) => b.outstanding_paise))} /><Kpi label="Overdue" value={money(sum((b) => (b.is_overdue ? b.outstanding_paise : 0)))} tone={d.bills.some((b) => b.is_overdue) ? 'bad' : undefined} hint={`${d.bills.filter((b) => b.is_overdue).length} invoices`} /></div>
      <Card title="Invoices"><div className="table-toolbar"><div className="search"><Search size={15} /><input aria-label="Search invoices" placeholder="Invoice, school or School ID" value={q} onChange={(e) => setQ(e.target.value)} /></div><select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option><option value="pending">Pending</option><option value="overdue">Overdue</option><option value="partially_paid">Partially paid</option><option value="paid">Paid</option><option value="waived">Waived</option></select></div>
        {d.bills.length > 0 && !bills.length ? <Empty title="No invoice matches" /> : <BillTable bills={bills.slice(0, shown)} manage={manage} onAction={setRow} withSchool />}{bills.length > shown && <button className="btn mt" onClick={() => setShown(shown + 25)}>Show more</button>}</Card>
      <Card title="Revenue report" actions={<><div className="seg"><button aria-pressed={by === 'month'} onClick={() => setBy('month')}>Monthly</button><button aria-pressed={by === 'year'} onClick={() => setBy('year')}>Yearly</button></div>{manage && <button className="btn btn-sm" onClick={() => setCost(true)}>Enter hosting cost</button>}</>}>
        <Chart kind="bar" data={report} x="month" xFormat={label} series={[{ key: 'billed_paise', label: 'Invoiced' }, { key: 'collected_paise', label: 'Received' }, ...(costs.length ? [{ key: 'cost_paise', label: 'Hosting cost' }] : [])]} format={(v) => money(v)} emptyLabel="No storage invoices or payments yet." />
        <DataTable rows={[...report].reverse()} exportName={`storage-revenue-${by}`} columns={[{ key: 'month', label: by === 'month' ? 'Month' : 'Year', render: (r) => label(r.month) }, ...(['billed_paise', 'credited_paise', 'collected_paise'] as const).map((k, i) => ({ key: k, label: ['Invoiced', 'Credited', 'Received'][i], align: 'right' as const, render: (r: Revenue) => money(r[k]), csv: (r: Revenue) => r[k] / 100 })),
          { key: 'cost_paise', label: 'Hosting cost', align: 'right', render: (r) => r.cost_paise === null ? <span className="muted">Not entered</span> : money(r.cost_paise), csv: (r) => r.cost_paise === null ? '' : r.cost_paise / 100 }, { key: 'margin', label: 'Gross margin', align: 'right', render: (r) => r.cost_paise === null ? '—' : <b className={r.collected_paise < r.cost_paise ? 'text-bad' : ''}>{signed(r.collected_paise - r.cost_paise)}</b>, csv: (r) => r.cost_paise === null ? '' : (r.collected_paise - r.cost_paise) / 100 }]} />
        <Note>Hosting cost is what RADX pays its providers, entered by hand from their bills. Margin is storage money received minus that cost. Package fees are in Subscription Management.</Note></Card>
    </>}
    {row && <BillDialog row={row} onClose={() => setRow(null)} done={() => void reload()} />}
    {cost && d && <CostDialog costs={d.costs} onClose={() => setCost(false)} done={() => void reload()} />}
  </>
}
function CostDialog({ costs, onClose, done }: { costs: Cost[]; onClose: () => void; done: () => void }) {
  const [month, setMonth] = useState(todayIST().slice(0, 7)), [category, setCategory] = useState('hosting'), [amount, setAmount] = useState<number | null>(null), [note, setNote] = useState('')
  const now = costs.filter((c) => c.month.slice(0, 7) === month)
  return <ActionDialog title="Enter hosting cost" confirmLabel="Save cost" onClose={onClose} description="Use the provider's bill for the whole platform. Saving the same month and type again replaces the amount." onConfirm={async (reason) => { if (amount === null) throw new Error('Enter the cost.'); await usageAction('set_cost', { month: `${month}-01`, category, amount_paise: amount, note }, reason); toast('Hosting cost saved'); done() }}>
    <div className="grid-2"><Field label="Month"><input type="month" max={todayIST().slice(0, 7)} value={month} onChange={(e) => setMonth(e.target.value)} /></Field><Field label="Type"><select value={category} onChange={(e) => setCategory(e.target.value)}>{[['hosting', 'Hosting plan'], ['storage', 'File storage'], ['database', 'Database'], ['bandwidth', 'Data transfer'], ['backup', 'Backups'], ['other', 'Other']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
    <Field label="Cost" hint={now.length ? `Already entered: ${now.map((c) => `${c.category} ${money(c.amount_paise)}`).join(', ')}` : undefined}><MoneyInput label="Cost" value={amount} onChange={setAmount} /></Field><Field label="Bill number or note"><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field></ActionDialog>
}
