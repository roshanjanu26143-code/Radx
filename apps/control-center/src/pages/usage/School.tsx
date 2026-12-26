import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, X } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { fmtAgo, fmtBytes, fmtDate, fmtNum } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Chart } from '../../components/Chart'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, Kpi, Note, PageHeader, Tabs, PageLoading } from '../../components/ui'
import { Field, GB, money, MoneyInput, toast } from '../subscriptions/shared'
import { BillDialog, gb, monthName, STEP, USAGE, usageAction, UsageBar, type Bill, type Month, type Row, type SchoolRow, type StorageRequest } from './shared'
import { BillTable } from './Invoices'

type Activity = { id: number; at: string; kind: string; images: number; files: number; bytes: number; old_bytes: number | null; new_bytes: number | null }
type Terms = { id: number; effective_month: string; price_paise_per_gb: number | null; minimum_bill_paise: number | null; included_bytes: number | null; billing_cycle: string | null; reason: string }
type Adjustment = { id: string; description: string; amount_paise: number; status: string; created_at: string }
type Data = {
  school: SchoolRow; daily: { day: string; used_bytes: number; allocated_bytes: number | null }[]; activity: Activity[]; requests: StorageRequest[]; data_measured_at: string | null; settings: { grace_days: number; limit_policy: string }
  bills?: Bill[]; months?: Month[]; terms?: Terms[]; adjustments?: Adjustment[]; unlinked_payments?: { id: string; reference: string; amount_paise: number }[]
}
type Dialog = 'terms' | 'extra' | 'charge' | 'invoice' | { request: StorageRequest; ok: boolean } | { cancel: Adjustment } | null
const items = (a: { images: number; files: number }) => [a.images && `${fmtNum(a.images)} image${a.images === 1 ? '' : 's'}`, a.files && `${fmtNum(a.files)} file${a.files === 1 ? '' : 's'}`].filter(Boolean).join(', ')
const what = (a: Activity) => a.kind === 'upload' ? `Uploaded ${items(a)}` : a.kind === 'large_upload' ? `Large upload: ${items(a)}` : a.kind === 'delete' ? `Deleted ${items(a)}` : a.kind === 'size_change' ? `Replaced ${items(a)}` : `Storage limit changed from ${gb(a.old_bytes)} to ${gb(a.new_bytes)}`

export function SchoolStorage() {
  const { id = '' } = useParams(), { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<Data>('usage.school', { p_school_id: id })
  const [tab, setTab] = useState('overview'), [dialog, setDialog] = useState<Dialog>(null), [bill, setBill] = useState<Row | null>(null), [days, setDays] = useState(90)
  const back = <Link className="back" to={`${USAGE}/schools`}><ArrowLeft size={14} />All schools</Link>
  if (error && !d) return <>{back}<ErrorState error={error} retry={reload} /></>
  if (loading && !d) return <PageLoading />
  if (!d) return null
  const s = d.school, manage = can('billing.manage'), pending = d.requests.find((r) => r.status === 'pending'), [current, previous] = d.bills ?? []
  const left = s.allocated_bytes === null ? null : Math.max(0, s.allocated_bytes - s.used_bytes), m = s.month
  const done = () => { void reload() }
  return <>
    {back}
    <PageHeader title={s.school_name} description={`${s.school_id}, ${s.plan_name ?? 'no plan'}${[s.email, s.phone].filter(Boolean).length ? `, ${[s.email, s.phone].filter(Boolean).join(', ')}` : ''}`} actions={<><Badge value={s.account_status} />
      {can('storage.manage') && <button className="btn" onClick={() => setDialog('extra')}>Change extra storage</button>}{manage && <><button className="btn" onClick={() => setDialog('terms')}>Set price</button><button className="btn btn-primary" onClick={() => setDialog('invoice')}>Generate invoice</button></>}</>} />
    {pending && <div className="request-bar"><div><b>This school asks for {gb(pending.extra_bytes)} more storage</b><small className="muted">Sent {fmtAgo(pending.created_at)}. At most {money(pending.quoted_paise)} a month if all of it is used.{pending.note ? ` "${pending.note}"` : ''}</small></div>
      {can('requests.manage') && pending.platform_request_id && <div className="row-gap"><button className="btn" onClick={() => setDialog({ request: pending, ok: false })}><X size={14} />Reject</button><button className="btn btn-primary" onClick={() => setDialog({ request: pending, ok: true })}><Check size={14} />Approve</button></div>}</div>}
    <Card><div className="shead"><div><div className="susage"><strong>{gb(s.used_bytes)}</strong><span>of {s.unlimited ? 'unlimited' : gb(s.allocated_bytes)}</span></div><UsageBar row={s} /></div>
      <dl>{([['Remaining', left === null ? '—' : gb(left)], ['Included', gb(s.included_bytes)], ['Extra approved', gb(s.extra_bytes)], ...(m ? [['Rate', `${money(m.price_paise)}/GB${s.negotiated ? ' (agreed)' : ''}`], ['This month so far', money(m.amount_paise)], ['Latest invoice', current ? money(current.total_paise) : 'None'], ['Invoice before', previous ? money(previous.total_paise) : 'None']] : [])] as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>
      {s.alert_step === 4 && <Note tone="warn">{STEP[4][1]}. {s.enforcement === 'monitor' ? 'This school is in monitor mode, so uploads are not blocked.' : d.settings.limit_policy === 'never_block' ? 'Uploads are not blocked.' : `Uploads stop ${d.settings.grace_days} days after ${fmtDate(s.limit_reached_at)} unless space is freed or more is approved.`} Files are never deleted.</Note>}</Card>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Usage' }, { id: 'activity', label: 'Activity' }, { id: 'billing', label: 'Billing', hidden: !d.bills }, { id: 'terms', label: 'Price and charges', hidden: !d.terms }, { id: 'requests', label: 'Requests' }]} />
    {tab === 'overview' && <>
      <div className="kpis"><Kpi label="Images" value={fmtNum(s.images_count ?? 0)} hint={`${gb(s.images_bytes)}, measured`} /><Kpi label="Files" value={fmtNum(s.files_count ?? 0)} hint={`${gb(s.files_bytes)}, measured`} />
        <Kpi label="Database records" value={fmtNum(s.data_rows)} hint="Exact count" /><Kpi label="Database space" value={fmtBytes(s.data_bytes_estimate)} hint="Estimate, not billed" /><Kpi label="Backups" value={<span className="na">Not available</span>} hint="The host gives no size per school" /></div>
      <Card title="Storage history" actions={<div className="seg">{[30, 90, 365].map((n) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n === 365 ? '1 year' : `${n} days`}</button>)}</div>}><Chart data={d.daily.slice(-days).map((x) => ({ day: x.day, used: x.used_bytes / GB }))} x="day" series={[{ key: 'used', label: 'Used (GB)' }]} format={(v) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })} /></Card>
      {m && <Card title={`${monthName(m.month)} so far`}><dl className="calc"><div><dt>Average use over {m.days} day{m.days === 1 ? '' : 's'}</dt><dd>{gb(m.average_bytes)}</dd></div>{m.not_billed_over_limit_bytes > 0 && <div><dt>Above the approved limit, not billed</dt><dd>{gb(m.not_billed_over_limit_bytes)}</dd></div>}<div><dt>Included</dt><dd>{gb(m.included_bytes)}</dd></div><div><dt>Additional</dt><dd>{m.additional_gb} GB at {money(m.price_paise)}</dd></div><div><dt>Charge before tax</dt><dd>{money(m.amount_paise)}</dd></div></dl>{m.days_not_measured > 0 && <Note tone="warn">{m.days_not_measured} days were not measured. They use the last measured size.</Note>}</Card>}
    </>}
    {tab === 'activity' && <Card title="Storage activity" subtitle="Counts and sizes. File names and contents stay with the school."><DataTable rows={d.activity} exportName={`storage-activity-${s.school_id}`} empty="No activity recorded yet." columns={[{ key: 'at', label: 'When', render: (a) => fmtDate(a.at, true) }, { key: 'kind', label: 'What', render: what, csv: what },
      { key: 'bytes', label: 'Size', align: 'right', render: (a) => a.kind === 'limit_change' ? '—' : `${a.kind === 'delete' || a.bytes < 0 ? '−' : '+'}${fmtBytes(Math.abs(a.bytes))}` }]} /></Card>}
    {tab === 'billing' && d.bills && <><Card title="Invoices"><BillTable bills={d.bills} manage={manage} unlinked={d.unlinked_payments} onAction={setBill} /></Card>
      <Card title="Finished months" subtitle="Usage, price and amount are fixed when a month closes."><DataTable rows={d.months ?? []} empty="No finished month yet." columns={[{ key: 'month', label: 'Month', render: (x) => monthName(x.month) }, { key: 'average_bytes', label: 'Average use', align: 'right', render: (x) => gb(x.average_bytes) }, { key: 'included_bytes', label: 'Included', align: 'right', render: (x) => gb(x.included_bytes) }, { key: 'additional_gb', label: 'Additional', align: 'right', render: (x) => `${x.additional_gb} GB` },
        { key: 'price_paise', label: 'Rate', align: 'right', render: (x) => money(x.price_paise) }, { key: 'amount_paise', label: 'Charge', align: 'right', render: (x) => money(x.amount_paise) }, { key: 'invoice_no', label: 'Invoice' }]} /></Card></>}
    {tab === 'terms' && d.terms && <div className="grid-2"><Card title="Price for this school" actions={manage && <button className="btn btn-sm" onClick={() => setDialog('terms')}>Set price</button>}>{d.terms.length ? <ul className="list">{d.terms.map((t) => <li key={t.id}><span>From {monthName(t.effective_month)}: {t.price_paise_per_gb === null && t.included_bytes === null && t.minimum_bill_paise === null ? 'standard price' : [t.price_paise_per_gb !== null && `${money(t.price_paise_per_gb)} per GB`, t.included_bytes !== null && `${gb(t.included_bytes)} included`, t.minimum_bill_paise !== null && `minimum ${money(t.minimum_bill_paise)}`].filter(Boolean).join(', ')}<small className="muted block">{t.reason}</small></span></li>)}</ul> : <Empty title="Standard price">This school pays the standard price.</Empty>}</Card>
      <Card title="Extra charges and discounts" subtitle="They go on the next invoice." actions={manage && <button className="btn btn-sm" onClick={() => setDialog('charge')}>Add</button>}>{d.adjustments?.length ? <ul className="list">{d.adjustments.map((a) => <li key={a.id}><span>{a.description}<small className="muted block">{a.status === 'pending' ? 'On the next invoice' : a.status}</small></span><span className="row-gap"><b>{a.amount_paise < 0 ? `−${money(-a.amount_paise)}` : money(a.amount_paise)}</b>{manage && a.status === 'pending' && <button className="btn btn-sm" onClick={() => setDialog({ cancel: a })}>Cancel</button>}</span></li>)}</ul> : <Empty title="None" />}</Card></div>}
    {tab === 'requests' && <Card title="Storage requests"><DataTable rows={d.requests} empty="This school has not asked for more storage." columns={[{ key: 'token', label: 'Number' }, { key: 'extra_bytes', label: 'Extra storage', align: 'right', render: (r) => `+${gb(r.extra_bytes)}` }, { key: 'quoted_paise', label: 'Most it can cost', align: 'right', render: (r) => `${money(r.quoted_paise)} a month` }, { key: 'created_at', label: 'Sent', render: (r) => fmtDate(r.created_at) }, { key: 'status', label: 'Decision', render: (r) => <Badge value={r.status} /> }, { key: 'reviewer_note', label: 'RADX reply' }]} /></Card>}

    {bill && <BillDialog row={bill} unlinked={d.unlinked_payments} onClose={() => setBill(null)} done={done} />}
    {dialog === 'extra' && <ExtraDialog s={s} onClose={() => setDialog(null)} done={done} />}
    {dialog === 'terms' && <TermsDialog s={s} onClose={() => setDialog(null)} done={done} />}
    {dialog === 'charge' && <ChargeDialog s={s} onClose={() => setDialog(null)} done={done} />}
    {dialog === 'invoice' && <ActionDialog title="Generate invoice" confirmLabel="Generate" onClose={() => setDialog(null)} description="One invoice is made for all finished months that are not invoiced yet, with waiting charges and discounts. The running month is not included." onConfirm={async (r) => { await usageAction('generate_invoice', { school_id: s.school_id }, r); toast('Invoice generated'); setTab('billing'); done() }} />}
    {dialog && typeof dialog === 'object' && 'cancel' in dialog && <ActionDialog title="Cancel this entry" confirmLabel="Cancel entry" onClose={() => setDialog(null)} description={dialog.cancel.description} onConfirm={async (r) => { await usageAction('cancel_adjustment', { adjustment_id: dialog.cancel.id }, r); done() }} />}
    {dialog && typeof dialog === 'object' && 'request' in dialog && <RequestDialog s={s} request={dialog.request} ok={dialog.ok} onClose={() => setDialog(null)} done={done} />}
  </>
}

function RequestDialog({ s, request: r, ok, onClose, done }: { s: SchoolRow; request: StorageRequest; ok: boolean; onClose: () => void; done: () => void }) {
  return <ActionDialog title={ok ? `Approve ${gb(r.extra_bytes)} more storage` : 'Reject this request'} confirmLabel={ok ? 'Approve' : 'Reject'} danger={!ok} onClose={onClose}
    description={ok ? <>{s.school_name} goes from {gb(s.allocated_bytes)} to <b>{gb((s.allocated_bytes ?? 0) + r.extra_bytes)}</b> now. It pays only for what it uses above its included storage. The school sees your reason.</> : 'Nothing changes for the school. It sees your reason.'}
    onConfirm={async (reason) => { await api('requests.action', { p_id: r.platform_request_id, p_action: 'status', p_params: { status: ok ? 'approved' : 'rejected', body: reason } }); toast(ok ? 'Storage approved' : 'Request rejected'); done() }} />
}
function ExtraDialog({ s, onClose, done }: { s: SchoolRow; onClose: () => void; done: () => void }) {
  const [v, setV] = useState(String(Math.round((s.extra_bytes / GB) * 100) / 100)), n = Number(v), bad = v.trim() === '' || !Number.isFinite(n) || n < 0
  return <ActionDialog title="Change extra storage" confirmLabel="Save" onClose={onClose} description="Storage on top of the package. It takes effect now." onConfirm={async (reason) => { if (bad) throw new Error('Enter a number of GB, 0 or more.'); await api('storage.action', { p_action: 'set_extra', p_params: { school_id: s.school_id, extra_bytes: Math.round(n * GB) }, p_reason: reason }); toast('Extra storage saved'); done() }}>
    {s.fixed_limit && <Note tone="warn">This school has a fixed limit, so extra storage has no effect until that limit is removed in Subscription Management.</Note>}
    <Field label="Extra storage (GB)"><input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></Field></ActionDialog>
}
function TermsDialog({ s, onClose, done }: { s: SchoolRow; onClose: () => void; done: () => void }) {
  const [price, setPrice] = useState<number | null>(s.negotiated ? s.price_paise ?? null : null), [min, setMin] = useState<number | null>(null), [inc, setInc] = useState(''), [cycle, setCycle] = useState(''), [start, setStart] = useState('next_month')
  return <ActionDialog title={`Storage price for ${s.school_name}`} confirmLabel="Save price" onClose={onClose} description="Leave a field empty to use the standard terms. Earlier invoices never change, and the school is told." onConfirm={async (reason) => {
    const g = inc.trim() === '' ? null : Number(inc); if (g !== null && (!Number.isFinite(g) || g < 0)) throw new Error('Enter the included storage in GB.')
    await usageAction('set_terms', { school_id: s.school_id, price_paise_per_gb: price, minimum_bill_paise: min, included_bytes: g === null ? null : Math.round(g * GB), billing_cycle: cycle || null, start }, reason); toast('Price saved'); done() }}>
    <div className="grid-2"><Field label="Price per GB a month"><MoneyInput label="Price per GB" value={price} onChange={setPrice} /></Field><Field label="Minimum monthly bill"><MoneyInput label="Minimum bill" value={min} onChange={setMin} /></Field>
      <Field label="Included storage (GB)"><input inputMode="decimal" placeholder="From the package" value={inc} onChange={(e) => setInc(e.target.value)} /></Field><Field label="Invoice every"><select value={cycle} onChange={(e) => setCycle(e.target.value)}><option value="">Standard</option><option value="monthly">Month</option><option value="quarterly">Quarter</option></select></Field></div>
    <Field label="Starts" hint="A price that costs the school more can only start next month."><select value={start} onChange={(e) => setStart(e.target.value)}><option value="next_month">Next month</option><option value="this_month">This month</option></select></Field></ActionDialog>
}
function ChargeDialog({ s, onClose, done }: { s: SchoolRow; onClose: () => void; done: () => void }) {
  const [kind, setKind] = useState('charge'), [text, setText] = useState(''), [amount, setAmount] = useState<number | null>(null)
  return <ActionDialog title="Add to the next invoice" confirmLabel="Add" onClose={onClose} onConfirm={async (reason) => { if (!amount) throw new Error('Enter an amount.'); await usageAction('add_adjustment', { school_id: s.school_id, description: text, amount_paise: kind === 'discount' ? -amount : amount }, reason); toast('Added to the next invoice'); done() }}>
    <Field label="Type" hint={kind === 'discount' ? 'Only a Super Owner can approve a discount.' : 'For example extra bandwidth or data recovery.'}><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="charge">Extra charge</option><option value="discount">Discount</option></select></Field>
    <Field label="Text on the invoice"><input maxLength={120} value={text} onChange={(e) => setText(e.target.value)} /></Field><Field label="Amount"><MoneyInput label="Amount" value={amount} onChange={setAmount} /></Field></ActionDialog>
}
