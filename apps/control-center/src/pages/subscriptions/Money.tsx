import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { useApi } from '../../lib/useApi'
import { fmtDate, fmtNum, pct, title, todayIST } from '../../lib/format'
import { printInvoice } from '../../lib/invoice'
import { ActionDialog, Badge, Card, DataTable, DateRange, Empty, ErrorState, Kpi, Note, PageHeader, Tabs, PageLoading } from '../../components/ui'
import { BarList, Chart } from '../../components/Chart'
import { Field, intervalLabel, money, MoneyInput, schoolAction, endOfDay, INTERVALS, SubBadge, toast, useAsk } from './shared'

const ProviderNote = ({ p, off }: { p: any; off?: boolean }) => (off || p?.status === 'connected' ? null : <Note tone="warn">Razorpay is not connected, so schools cannot pay online yet. Add the three Razorpay keys as Supabase secrets. Until then you can record bank transfers from a school’s page.</Note>)
const REVIEW: Record<string, string> = { outdated_order: 'Paid an old order after the plan had changed', amount_mismatch: 'Amount differs from the order', duplicate_payment: 'Paid twice for the same order', unknown_order: 'No matching order' }
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })
const rate = (a: number, b: number) => (b ? `${pct(a, b)}%` : '—')

export function SubOverview() {
  const { data: d, error, loading, reload } = useApi<any>('subscriptions.overview')
  return <><PageHeader title="Subscription overview" description="Packages, school subscriptions and money at a glance." actions={<Link className="btn btn-primary" to="/p/acadamix/subscriptions/packages">Manage packages</Link>} />
    <ErrorState error={error} retry={reload} />{loading && !d ? <PageLoading /> : d && <>
      <ProviderNote p={d.provider} />
      {d.schools.not_enforced > 0 && <Note>{d.schools.not_enforced} school(s) are in monitor mode: limits are recorded but nothing is blocked. <Link to="/p/acadamix/subscriptions/schools">Review schools</Link></Note>}
      <h4>Schools</h4><div className="kpis"><Kpi label="Total schools" value={fmtNum(d.schools.total)} /><Kpi label="Active" value={fmtNum(d.schools.active)} hint={`${d.schools.paying} paying`} /><Kpi label="On trial" value={fmtNum(d.schools.trial)} /><Kpi label="Grace period" value={fmtNum(d.schools.grace)} tone={d.schools.grace ? 'warn' : undefined} /><Kpi label="Awaiting payment" value={fmtNum(d.schools.payment_pending)} /><Kpi label="Expired" value={fmtNum(d.schools.expired)} tone={d.schools.expired ? 'bad' : undefined} /><Kpi label="Cancelled" value={fmtNum(d.schools.cancelled)} /><Kpi label="Trial conversion" value={rate(d.trial_conversion.converted, d.trial_conversion.started)} hint={`${d.trial_conversion.converted} of ${d.trial_conversion.started} trials, last 12 months`} /></div>
      <div className="grid-2">
        <Card title="Money collected" subtitle="Payments confirmed by Razorpay or recorded by RADX, last 12 months."><div className="kpis two"><Kpi label="Collected" value={money(d.collected.gross_paise - d.collected.refunded_paise)} hint="After refunds" /><Kpi label="Failed payments" value={fmtNum(d.collected.failed)} tone={d.collected.failed ? 'bad' : undefined} /></div></Card>
        <Card title="Projected revenue" subtitle="An estimate from current paid subscriptions. It is not money received."><div className="kpis two"><Kpi label="Monthly recurring (MRR)" value={money(d.recurring.mrr_paise)} /><Kpi label="Yearly recurring (ARR)" value={money(d.recurring.arr_paise)} hint="MRR × 12" /></div></Card>
      </div>
      <div className="grid-2">
        <Card title="Schools by package"><BarList items={d.distribution.map((x: any) => ({ label: x.name, value: x.schools, hint: x.paying ? `${x.paying} paying` : undefined }))} /></Card>
        <Card title="Packages"><ul className="list">{[['Published', d.packages.published], ['Scheduled', d.packages.scheduled], ['Draft', d.packages.draft], ['Archived', d.packages.archived], ['Total', d.packages.total]].map(([k, v]) => <li key={k}><span>{k}</span><strong>{fmtNum(v)}</strong></li>)}</ul></Card>
      </div>
      <Card title="Renewals in the next 30 days">{d.renewals_30d.length ? <DataTable rows={d.renewals_30d} columns={[{ key: 'school_name', label: 'School', render: (r) => <Link to={`/p/acadamix/subscriptions/schools/${r.school_id}`}>{r.school_name}</Link> }, { key: 'plan', label: 'Package' }, { key: 'ends_at', label: 'Renews', render: (r) => fmtDate(r.ends_at) }, { key: 'amount_paise', label: 'Before tax', align: 'right', render: (r) => money(r.amount_paise) }, { key: 'cancelling', label: '', render: (r) => r.cancelling && <SubBadge value="cancellation_scheduled" /> }]} /> : <Empty title="No renewals due" />}</Card></>}
  </>
}

export function RevenueAnalytics() {
  const [range, setRange] = useState({ from: todayIST(-364), to: todayIST() })
  const { data: d, error, loading, reload } = useApi<any>('subscriptions.overview', { p_from: range.from, p_to: range.to })
  const c = d?.changes ?? {}
  return <><PageHeader title="Revenue analytics" description="Collected money comes from payment records. Projections are kept separate." actions={<DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />} />
    <ErrorState error={error} retry={reload} />{loading && !d ? <PageLoading /> : d && <>
      <h4>Collected in this period</h4><div className="kpis"><Kpi label="Payments received" value={money(d.collected.gross_paise)} hint={`${d.collected.payments} payment(s)`} /><Kpi label="Refunded" value={money(d.collected.refunded_paise)} /><Kpi label="Kept after refunds" value={money(d.collected.gross_paise - d.collected.refunded_paise)} hint="Includes GST" /><Kpi label="GST in invoices" value={money(d.tax_paise)} /><Kpi label="Offline payments" value={money(d.collected.offline_paise)} /><Kpi label="Failed payments" value={fmtNum(d.collected.failed)} /></div>
      <Card title="Collected by month"><Chart kind="bar" data={d.by_month} x="month" xFormat={month} format={(v) => `₹${v.toLocaleString('en-IN')}`} series={[{ key: 'collected', label: 'Kept after refunds' }, { key: 'refunded', label: 'Refunded' }]} emptyLabel="No payments were received in this period." /></Card>
      <div className="grid-2"><Card title="Invoiced by package and add-on" subtitle="Before discounts and tax."><BarList items={d.by_package.map((x: any) => ({ label: x.name, value: Number(x.amount_paise) / 100, hint: x.type === 'addon' ? 'add-on' : undefined }))} format={(v) => `₹${v.toLocaleString('en-IN')}`} empty="No invoices in this period." /></Card>
        <Card title="Changes in this period"><ul className="list">{[['Trials started', c.trial_started], ['Trials converted', c.trial_converted], ['Upgrades', c.upgrade], ['Downgrades', c.downgrade], ['Renewals', d.renewal_success.renewed], ['Came back after expiry', c.reactivation], ['Expired', d.churn.expired], ['Cancelled', d.churn.cancelled]].map(([k, v]) => <li key={k}><span>{k}</span><strong>{fmtNum(v ?? 0)}</strong></li>)}
          <li><span>Trial conversion</span><strong>{rate(d.trial_conversion.converted, d.trial_conversion.started)}</strong></li><li><span>Renewal success</span><strong>{rate(d.renewal_success.renewed, d.renewal_success.renewed + d.renewal_success.lost)}</strong></li></ul></Card></div>
      <h4>Projected (not collected)</h4><div className="kpis"><Kpi label="MRR today" value={money(d.recurring.mrr_paise)} /><Kpi label="ARR today" value={money(d.recurring.arr_paise)} />{d.distribution.filter((x: any) => x.mrr_paise > 0).map((x: any) => <Kpi key={x.code} label={`${x.name} MRR`} value={money(x.mrr_paise)} />)}</div></>}
  </>
}

const schoolCol = { key: 'school_name', label: 'School', render: (r: any) => (r.school_id ? <Link to={`/p/acadamix/subscriptions/schools/${r.school_id}`}>{r.school_name ?? r.buyer?.name ?? r.school_id}</Link> : <span className="muted">Not linked</span>) }
type Ways = { payment_gateway_enabled?: boolean; manual_payment_enabled?: boolean; manual_payment_details?: string }
/** Two switches for the Super Owner. The database applies them; this card only shows and changes them. */
function PaymentWays({ s, connected, reload }: { s: Ways; connected: boolean; reload: () => void }) {
  const { me } = useAuth(); const owner = me?.role === 'super_owner'; const [ask, dialog] = useAsk()
  const [details, setDetails] = useState(s.manual_payment_details ?? '')
  useEffect(() => setDetails(s.manual_payment_details ?? ''), [s.manual_payment_details])
  if (s.payment_gateway_enabled === undefined || s.manual_payment_enabled === undefined) return null // database without the switches
  const save = async (p: Ways, r: string, done: string) => { await api('subscriptions.settings', { p_params: p, p_reason: r }); toast(done); reload() }
  const flip = (key: 'payment_gateway_enabled' | 'manual_payment_enabled', name: string, off: string, other?: boolean) => { const on = !s[key]
    ask({ title: `Switch ${on ? 'on' : 'off'} ${name}?`, danger: !on, confirmLabel: on ? 'Switch on' : 'Switch off', description: on ? 'Schools see this way to pay from now on.' : <>{off}{!other && <strong> The other way is off too, so schools will not be able to pay for a plan.</strong>}</>, run: (r) => save({ [key]: on }, r, `${name[0].toUpperCase()}${name.slice(1)} is ${on ? 'on' : 'off'}`) }) }
  const row = (key: 'payment_gateway_enabled' | 'manual_payment_enabled', label: string, hint: string, run: () => void) => <div className="way"><div><strong>{label}</strong><small className="muted">{hint}</small></div><span className="small">{s[key] ? 'On' : 'Off'}</span><button type="button" role="switch" aria-checked={s[key]} aria-label={label} className="switch" disabled={!owner} onClick={run} /></div>
  return <Card title="How schools can pay" subtitle={owner ? 'Applies to every school, for plans and add-ons.' : 'Only the Super Owner can change this.'}>
    {row('payment_gateway_enabled', 'Payment gateway', connected ? 'Schools pay online through Razorpay and the plan starts at once.' : 'Schools pay online through Razorpay. It works once Razorpay is connected.', () => flip('payment_gateway_enabled', 'payment gateway', 'Schools cannot start a new online payment. Payments already made are still applied, and refunds still work.', s.manual_payment_enabled))}
    {row('manual_payment_enabled', 'Manual payment', 'Schools pay by bank transfer, UPI, cheque or cash. You record it on the school’s page.', () => flip('manual_payment_enabled', 'manual payment', 'Schools no longer see it, and nobody can record a payment for a plan. Storage invoices can still be recorded.', s.payment_gateway_enabled && connected))}
    {s.manual_payment_enabled && <div className="way-details"><Field label="Payment details schools see" hint="Bank account, IFSC or UPI ID. Only a signed-in school Admin sees this."><textarea rows={3} maxLength={600} disabled={!owner} value={details} placeholder="Not entered yet" onChange={(e) => setDetails(e.target.value)} /></Field>
      {owner && details.trim() !== s.manual_payment_details && <button className="btn btn-primary btn-sm" onClick={() => ask({ title: 'Save payment details?', confirmLabel: 'Save details', description: 'Check every digit. Schools will send money to this account.', body: <pre className="way-preview">{details.trim() || 'No details'}</pre>, run: (r) => save({ manual_payment_details: details.trim() }, r, 'Payment details saved') })}>Save details</button>}</div>}{dialog}</Card>
}
export function Payments() {
  const { can } = useAuth(); const { data: d, error, loading, reload } = useApi<any>('subscriptions.billing'); const cat = useApi<any>('subscriptions.catalog')
  const [tab, setTab] = useState('payments'); const [status, setStatus] = useState(''); const [refund, setRefund] = useState<any>(null); const [ask, dialog] = useAsk()
  const rows = (d?.payments ?? []).filter((p: any) => !status || (status === 'review' ? p.needs_review : p.status === status)); const review = (d?.payments ?? []).filter((p: any) => p.needs_review).length
  const paid = (p: any) => Number(p.amount_paise ?? Math.round(p.amount * 100))
  const offline = (r: any) => { let ref = ''; ask({ title: 'Complete offline refund', description: `Confirm that ${money(r.amount_paise)} has been sent back to the school. A credit note is issued.`, confirmLabel: 'Refund sent', body: <Field label="Bank reference of the refund"><input onChange={(e) => { ref = e.target.value }} /></Field>,
    run: async (reason) => { await api('subscriptions.refund_offline', { p_refund_id: r.id, p_reference: ref, p_reason: reason }); reload() } }) }
  return <><PageHeader title="Payments" description="Only payments confirmed by Razorpay, or recorded by RADX with a bank reference, appear here." />
    <ErrorState error={error} retry={reload} />{loading && !d ? <PageLoading /> : d && <>{cat.data && <PaymentWays s={cat.data.settings} connected={d.provider?.status === 'connected'} reload={cat.reload} />}<ProviderNote p={d.provider} off={cat.data?.settings.payment_gateway_enabled === false} />{review > 0 && <Note tone="warn">{review} payment(s) need your review: money was received but could not be applied automatically. Open the school to give the plan, or refund it.</Note>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'payments', label: 'Payments' }, { id: 'refunds', label: 'Refunds' }, { id: 'attempts', label: 'Checkouts' }, { id: 'webhooks', label: 'Razorpay messages' }]} />
      <Card>{tab === 'payments' && <DataTable rows={rows} exportName="subscription-payments" searchKeys={['school_name', 'school_id', 'provider_payment_id', 'invoice_no']} empty="No payments yet."
        toolbar={<select aria-label="Payment status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All payments</option><option value="captured">Received</option><option value="failed">Failed</option><option value="refunded">Refunded</option><option value="partially_refunded">Partly refunded</option><option value="review">Needs review</option></select>}
        columns={[{ key: 'created_at', label: 'Date', render: (r: any) => fmtDate(r.created_at, true) }, schoolCol, { key: 'amount_paise', label: 'Amount', align: 'right', render: (r: any) => <>{money(paid(r))}{r.refunded_paise > 0 && <small className="muted block">{money(r.refunded_paise)} refunded</small>}</>, csv: (r: any) => paid(r) / 100 },
          { key: 'status', label: 'Status', render: (r: any) => <><Badge value={r.status} label={r.status === 'captured' ? 'received' : undefined} />{r.needs_review && <small className="text-bad block">{REVIEW[r.review_note] ?? r.review_note ?? 'Needs review'}</small>}{r.failure_reason && <small className="muted block">{r.failure_reason}</small>}</> },
          { key: 'provider', label: 'Paid by', render: (r: any) => `${r.provider === 'offline' ? 'Offline' : title(r.provider)}${r.method ? `, ${r.method}` : ''}` }, { key: 'provider_payment_id', label: 'Reference', render: (r: any) => <span className="code-sm">{r.provider_payment_id}</span> }, { key: 'invoice_no', label: 'Invoice' },
          { key: 'x', label: '', csv: () => '', render: (r: any) => can('billing.manage') && ['captured', 'partially_refunded'].includes(r.status) && <button className="btn btn-sm" onClick={() => setRefund(r)}>Refund</button> }]} />}
        {tab === 'refunds' && <DataTable rows={d.refunds} empty="No refunds." columns={[{ key: 'created_at', label: 'Date', render: (r: any) => fmtDate(r.created_at, true) }, { key: 'school_id', label: 'School' }, { key: 'amount_paise', label: 'Amount', align: 'right', render: (r: any) => money(r.amount_paise) }, { key: 'status', label: 'Status', render: (r: any) => <Badge value={r.status} /> }, { key: 'payment_ref', label: 'Payment' }, { key: 'reason', label: 'Reason' },
          { key: 'x', label: '', render: (r: any) => can('billing.manage') && r.status === 'requested' && d.payments.find((p: any) => p.id === r.payment_id)?.provider === 'offline' && <button className="btn btn-sm" onClick={() => offline(r)}>Mark as sent</button> }]} />}
        {tab === 'attempts' && <DataTable rows={d.attempts} searchKeys={['school_name', 'school_id', 'plan_code']} empty="No school has opened checkout yet." columns={[{ key: 'created_at', label: 'Started', render: (r: any) => fmtDate(r.created_at, true) }, schoolCol, { key: 'kind', label: 'For', render: (r: any) => `${title(r.kind)} ${r.plan_code ?? ''}` }, { key: 'interval', label: 'Period', render: (r: any) => intervalLabel(r.interval) }, { key: 'amount_paise', label: 'Amount', align: 'right', render: (r: any) => money(r.amount_paise) }, { key: 'status', label: 'Status', render: (r: any) => <SubBadge value={r.status} /> }, { key: 'failure_reason', label: 'Problem' }]} />}
        {tab === 'webhooks' && <DataTable rows={d.webhooks} empty="Razorpay has not sent anything yet." columns={[{ key: 'received_at', label: 'Received', render: (r: any) => fmtDate(r.received_at, true) }, { key: 'event_type', label: 'Event' }, { key: 'signature_valid', label: 'Signature', render: (r: any) => <Badge value={r.signature_valid ? 'verified' : 'rejected'} /> }, { key: 'status', label: 'Status', render: (r: any) => <Badge value={r.status} /> }, { key: 'error', label: 'Error' }]} />}</Card></>}
    {refund && <RefundDialog payment={refund} left={paid(refund) - d.refunds.filter((r: any) => r.payment_id === refund.id && r.status !== 'failed').reduce((n: number, r: any) => n + r.amount_paise, 0)} onClose={() => setRefund(null)} onDone={reload} />}{dialog}</>
}
function RefundDialog({ payment, left, onClose, onDone }: { payment: any; left: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState<number | null>(left)
  return <ActionDialog title="Refund payment" danger confirmLabel="Refund" onClose={onClose} description={<>{payment.provider === 'offline' ? 'This records the request. Send the money yourself, then mark it as sent.' : 'The money goes back through Razorpay. It is marked as refunded when Razorpay confirms it.'} The school’s subscription does not end automatically.</>}
    onConfirm={async (reason) => { if (!amount || amount > left) throw new Error(`Enter an amount up to ${money(left)}.`); await api('subscriptions.refund', { payment_id: payment.id, amount_paise: amount, reason }); toast('Refund requested'); onDone() }}>
    <Field label="Amount to refund" hint={`Up to ${money(left)}`}><MoneyInput label="Refund amount" value={amount} onChange={setAmount} /></Field></ActionDialog>
}

export function Invoices() {
  const { data: d, error, loading, reload } = useApi<any>('subscriptions.billing'); const [type, setType] = useState('')
  return <><PageHeader title="Invoices" description="Issued automatically for each confirmed payment. Issued invoices are never edited; corrections use credit notes." />
    <ErrorState error={error} retry={reload} />{loading && !d ? <PageLoading /> : d && <Card><DataTable rows={d.invoices.filter((i: any) => !type || i.doc_type === type).map((i: any) => ({ ...i, buyer_name: i.buyer?.name }))} exportName="subscription-invoices" searchKeys={['invoice_no', 'buyer_name', 'school_id']} empty="No invoices yet. The first one appears after the first payment."
      toolbar={<select aria-label="Document type" value={type} onChange={(e) => setType(e.target.value)}><option value="">Invoices and credit notes</option><option value="invoice">Invoices</option><option value="credit_note">Credit notes</option></select>}
      columns={[{ key: 'invoice_no', label: 'Number' }, { key: 'issued_at', label: 'Date', render: (r: any) => fmtDate(r.issued_at) }, { ...schoolCol, key: 'buyer_name' }, { key: 'doc_type', label: 'Type', render: (r: any) => (r.doc_type === 'invoice' ? 'Invoice' : 'Credit note') }, { key: 'taxable_paise', label: 'Taxable', align: 'right', render: (r: any) => money(r.taxable_paise), csv: (r: any) => r.taxable_paise / 100 },
        { key: 'tax', label: 'GST', align: 'right', render: (r: any) => money(r.cgst_paise + r.sgst_paise + r.igst_paise), csv: (r: any) => (r.cgst_paise + r.sgst_paise + r.igst_paise) / 100 }, { key: 'total_paise', label: 'Total', align: 'right', render: (r: any) => <strong>{money(r.total_paise)}</strong>, csv: (r: any) => r.total_paise / 100 },
        { key: 'x', label: '', csv: () => '', render: (r: any) => <button className="btn btn-sm" onClick={() => printInvoice(r)}><Download size={13} />PDF</button> }]} /></Card>}</>
}

export function CustomPricing() {
  const { can } = useAuth(); const { data: d, error, loading, reload } = useApi<any>('subscriptions.billing'); const [open, setOpen] = useState(false); const [ask, dialog] = useAsk()
  return <><PageHeader title="Custom pricing" description="Prices agreed with one school. They replace the public price for that school only." actions={can('billing.manage') && <button className="btn btn-primary" onClick={() => setOpen(true)}>Set a price</button>} />
    <ErrorState error={error} retry={reload} />{loading && !d ? <PageLoading /> : d && <><Card title="Agreed prices"><DataTable rows={d.negotiated} searchKeys={['school_name', 'school_id', 'plan_code']} empty="No agreed prices. Every school sees the public prices." columns={[schoolCol, { key: 'plan_code', label: 'Package' }, { key: 'billing_interval', label: 'Period', render: (r: any) => `${intervalLabel(r.billing_interval)} (${r.months} mo)` }, { key: 'amount_paise', label: 'Agreed price', align: 'right', render: (r: any) => <strong>{money(r.amount_paise)}</strong> }, { key: 'list_paise', label: 'Public price', align: 'right', render: (r: any) => money(r.list_paise) }, { key: 'valid_until', label: 'Valid until', render: (r: any) => (r.valid_until ? fmtDate(r.valid_until) : 'No end date') }, { key: 'status', label: 'Status', render: (r: any) => <Badge value={r.status === 'active' ? 'active' : 'disabled'} label={r.status} /> }, { key: 'reason', label: 'Reason' },
      { key: 'x', label: '', render: (r: any) => can('billing.manage') && r.status === 'active' && <button className="btn btn-sm" onClick={() => ask({ title: 'Remove agreed price?', description: 'The school sees the public price for its next purchase. What it already paid does not change.', confirmLabel: 'Remove', danger: true, run: async (reason) => { await schoolAction(r.school_id, 'negotiated_price', { plan_code: r.plan_code, interval: r.billing_interval, amount_paise: null }, reason); reload() } })}>Remove</button> }]} /></Card>
      <Card title="Custom features and limits" subtitle="Set from a school’s page."><DataTable rows={d.custom} searchKeys={['school_name', 'school_id']} empty="No school has custom features or limits." columns={[schoolCol, { key: 'feature_key', label: 'What', render: (r: any) => r.feature_key ?? r.limit_key }, { key: 'value', label: 'Change', render: (r: any) => (r.feature_key ? (r.feature_enabled ? 'Turned on' : 'Turned off') : r.is_unlimited ? 'Unlimited' : `${r.limit_mode === 'add' ? '+' : ''}${fmtNum(r.limit_value)}`) }, { key: 'valid_until', label: 'Until', render: (r: any) => (r.valid_until ? fmtDate(r.valid_until) : 'No end date') }, { key: 'reason', label: 'Reason' }]} /></Card></>}
    {open && <PriceDialog onClose={() => setOpen(false)} onDone={reload} />}{dialog}</>
}
export function PriceDialog({ school, onClose, onDone }: { school?: string; onClose: () => void; onDone: () => void }) {
  const cat = useApi<any>('subscriptions.catalog'), schools = useApi<any>(school ? null : 'subscriptions.schools')
  const plans = (cat.data?.plans ?? []).filter((p: any) => p.category !== 'trial' && p.status !== 'archived')
  const [f, setF] = useState({ school: school ?? '', plan: '', interval: 'yearly', months: 24, amount: null as number | null, until: '' })
  const list = plans.find((p: any) => p.code === f.plan)?.current?.prices.find((x: any) => x.billing_interval === f.interval && x.is_enabled)
  return <ActionDialog title="Set an agreed price" confirmLabel="Save price" description="Applies to the school’s next purchase or renewal. The school is told in the app." onClose={onClose} onConfirm={async (reason) => { if (!f.school || !f.plan || f.amount === null) throw new Error('Choose the school, the package and the price.')
    await schoolAction(f.school, 'negotiated_price', { plan_code: f.plan, interval: f.interval, ...(f.interval === 'custom' ? { months: f.months } : {}), amount_paise: f.amount, valid_until: endOfDay(f.until) }, reason); onDone() }}>
    {!school && <Field label="School"><select value={f.school} onChange={(e) => setF({ ...f, school: e.target.value })}><option value="">Choose a school</option>{(schools.data ?? []).map((s: any) => <option key={s.school_id} value={s.school_id}>{s.school_name} ({s.school_id})</option>)}</select></Field>}
    <div className="grid-2 tight"><Field label="Package"><select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}><option value="">Choose a package</option>{plans.map((p: any) => <option key={p.code} value={p.code}>{(p.current ?? p.draft).name}</option>)}</select></Field>
      <Field label="Billing period"><select value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value })}>{INTERVALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      {f.interval === 'custom' && <Field label="Months"><input type="number" min={1} max={60} value={f.months} onChange={(e) => setF({ ...f, months: Number(e.target.value) })} /></Field>}
      <Field label="Price before GST" hint={list ? `Public price ${money(list.amount_paise)}` : undefined}><MoneyInput label="Agreed price" value={f.amount} onChange={(amount) => setF({ ...f, amount })} /></Field>
      <Field label="Valid until" hint="Leave empty for no end date"><input type="date" value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></Field></div></ActionDialog>
}
