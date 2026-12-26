import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, Building2, Check, CheckCircle2, Clock, Crown, Download, Info, Minus, Package, Plus, Rocket, School, ShieldCheck, Sparkles, X, XCircle } from 'lucide-react'
import type { PushNotice } from '../admin-settings/AdminSettings'
import { amount, checkout, day, daysLeft, intervalLabel, money, monthly, NotReady, pay, perLabel, rpc, type Addon, type AddonPick, type Catalog, type PayResult, type Plan, type Profile, type Quote, type SchoolSubscription } from './api'
import { refreshEntitlements } from './entitlements'
import { printInvoice } from './invoice'
import './subscription.css'

type Tab = 'overview' | 'plan' | 'plans' | 'usage' | 'addons' | 'invoices' | 'renewal'
const TABS: [Tab, string][] = [['overview', 'Overview'], ['plan', 'My plan'], ['plans', 'Plans'], ['usage', 'Usage'], ['addons', 'Add-ons'], ['invoices', 'Invoices'], ['renewal', 'Renewal']]
const ICON: Record<string, typeof Package> = { sparkles: Sparkles, school: School, rocket: Rocket, crown: Crown, building: Building2, package: Package }
const STATUS: Record<string, [string, string]> = { trial: ['Free trial', 'info'], active: ['Active', 'good'], cancellation_scheduled: ['Ends at period end', 'warn'], grace_period: ['Needs renewal', 'warn'], past_due: ['Needs renewal', 'warn'], payment_pending: ['Waiting for payment', 'warn'], expired: ['Ended', 'bad'], cancelled: ['Cancelled', 'bad'], suspended: ['Paused by RADX', 'bad'] }
const CHANGE: Record<string, string> = { trial_started: 'Free trial started', trial_converted: 'First plan bought', purchase: 'Plan bought', upgrade: 'Upgraded', downgrade: 'Changed to a smaller plan', renewal: 'Renewed', version_change: 'Plan updated', reactivation: 'Started again', admin_change: 'Changed by RADX' }
type Choice = { type: 'plan'; plan: Plan; interval: string } | { type: 'addon'; addon: Addon }
type Ctx = { schoolId: string; d: SchoolSubscription; c: Catalog; reload: () => Promise<unknown>; push: PushNotice; go: (t: Tab) => void; buy: (x: Choice) => void }

export default function Billing({ schoolId, pushNotice }: { schoolId: string; pushNotice: PushNotice }) {
  const [d, setD] = useState<SchoolSubscription | null>(null), [c, setC] = useState<Catalog | null>(null), [error, setError] = useState<Error | null>(null)
  const [tab, setTab] = useState<Tab>('overview'), [choice, setChoice] = useState<Choice | null>(null)
  const load = useCallback(async () => {
    try { const [a, b] = await Promise.all([rpc<SchoolSubscription>('get_school_subscription', { p_school_id: schoolId }), rpc<Catalog>('get_published_plans', { p_school_id: schoolId })]); setD(a); setC(b); setError(null); void refreshEntitlements(schoolId); return a }
    catch (e) { setError(e as Error); return null }
  }, [schoolId])
  useEffect(() => { void load() }, [load])
  if (error && !d) return <div className="sb ax-card"><div className="sb-state"><AlertTriangle size={20}/><b>{error instanceof NotReady ? 'Not available yet' : 'Could not load your subscription'}</b><p>{error.message}</p><button type="button" className="secondary-action" onClick={() => void load()}>Try again</button></div></div>
  if (!d || !c) return <div className="sb ax-stack" role="status" aria-label="Loading your subscription"><div className="sb-skel"/><div className="sb-skel sb-skel-tall"/></div>
  const ctx: Ctx = { schoolId, d, c, reload: load, push: pushNotice, go: t => { setChoice(null); setTab(t) }, buy: setChoice }
  if (choice) return <div className="sb"><Checkout x={ctx} choice={choice} onClose={() => setChoice(null)}/></div>
  return <div className="sb ax-stack">
    <div className="sb-tabs" role="tablist" aria-label="Subscription and billing">{TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'overview' && <Overview x={ctx}/>}{tab === 'plan' && <MyPlan x={ctx}/>}{tab === 'plans' && <Plans x={ctx}/>}{tab === 'usage' && <Usage x={ctx}/>}{tab === 'addons' && <Addons x={ctx}/>}{tab === 'invoices' && <Invoices x={ctx}/>}{tab === 'renewal' && <Renewal x={ctx}/>}
  </div>
}

const Status = ({ value }: { value: string }) => { const [l, t] = STATUS[value] ?? [value, 'info']; return <span className={'sb-badge ' + t}>{l}</span> }
const Card = ({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) => <section className="ax-card">{title && <div className="ax-card-head"><h3>{title}</h3>{action}</div>}{children}</section>
const paidPlan = (x: Ctx) => x.d.subscription.basis === 'paid' && !!x.d.subscription.period_end && ['active', 'cancellation_scheduled', 'grace_period', 'past_due'].includes(x.d.subscription.status)
function headline({ d }: Ctx): string {
  const s = d.subscription, left = daysLeft(s.status === 'trial' ? s.trial_ends_at : s.period_end)
  if (s.status === 'trial') return `${Math.max(0, left ?? 0)} day${left === 1 ? '' : 's'} left in your free trial. It ends on ${day(s.trial_ends_at)}.`
  if (s.status === 'grace_period' || s.status === 'past_due') return `Your plan ended on ${day(s.period_end)}. Everything keeps working until ${day(d.entitlements.grace_ends_at)}.`
  if (s.status === 'cancellation_scheduled') return `Your plan stops on ${day(s.period_end)}. Your data is kept.`
  if (s.status === 'active') return s.period_end ? `Active until ${day(s.period_end)}.` : 'Active, with no end date.'
  if (s.status === 'suspended') return 'RADX has paused this subscription. Contact RADX in Settings, RADX Support.'
  if (s.status === 'payment_pending') return 'Your plan starts after payment is confirmed.'
  return 'You can see your school data. Choose a plan to add and change records again.'
}
function UsageBars({ x, keys }: { x: Ctx; keys: string[] }) {
  return <div className="sb-usage">{keys.map(k => { const u = x.d.usage[k]; if (!u) return null; const p = u.percent ?? 0, tone = p >= 100 ? 'bad' : p >= 80 ? 'warn' : ''
    return <div key={k}><div className="sb-usage-top"><b>{u.name}</b><span>{u.limit === 0 && !u.unlimited ? 'Not in your plan' : u.used === null ? 'Not measured' : amount(u.unit, u.used)}{u.unlimited ? ', unlimited' : u.limit ? ` of ${amount(u.unit, u.limit)}` : ''}</span></div>
      {!u.unlimited && !!u.limit && <div className="sb-bar" role="meter" aria-label={u.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, p)}><i className={tone} style={{ width: Math.min(100, p) + '%' }}/></div>}
      {!u.limit ? null : p >= 100 ? <small className="sb-bad">Limit reached</small> : p >= 80 && <small className="sb-warn">Close to the limit</small>}</div> })}</div>
}

function Overview({ x }: { x: Ctx }) {
  const { d } = x, s = d.subscription, unread = d.notifications.filter(n => !n.read), paid = paidPlan(x)
  const over = Object.values(d.usage).some(u => (u.percent ?? 0) > 100)
  const renew = paid && !s.next_paid && s.renewal_opens_at && new Date(s.renewal_opens_at) <= new Date()
  return <><section className="ax-card sb-hero"><div><Status value={s.status}/><h2>{d.entitlements.plan_name}</h2><p>{headline(x)}</p>{s.pending && <p><Info size={14}/> Changes to {s.pending.plan_name} at the next renewal.</p>}</div>
    <div className="sb-hero-side">{paid && <strong>{money(s.price_paise, s.currency)} <small>{perLabel(s.interval, s.months)}</small></strong>}{s.basis === 'complimentary' && <strong><small>Given by RADX</small></strong>}
      <button type="button" className="primary-action" onClick={() => x.go(renew ? 'renewal' : 'plans')}>{renew ? 'Renew now' : paid ? 'Change plan' : 'Choose a plan'}</button></div></section>
    {d.entitlements.enforcement === 'monitor' && over && <div className="sb-note"><Info size={16}/><p>Your school uses more than this plan includes. Nothing is blocked now, and RADX will talk to you before that changes.</p></div>}
    <div className="ax-grid-2"><Card title="Usage" action={<button type="button" className="ax-link-button" onClick={() => x.go('usage')}>See all</button>}><UsageBars x={x} keys={['students', 'staff_accounts', 'storage_bytes', 'ai_requests_month']}/></Card>
      <Card title="Messages" action={unread.length > 0 && <button type="button" className="ax-link-button" onClick={() => rpc('mark_billing_notifications_read', { p_school_id: x.schoolId }).then(x.reload, e => x.push({ tone: 'error', title: 'Not saved', body: e.message }))}>Mark as read</button>}>
        {d.notifications.length ? <ul className="sb-messages">{d.notifications.slice(0, 5).map(n => <li key={n.id} className={n.read ? '' : 'unread'}><b>{n.title}</b><span>{n.body}</span><small>{day(n.created_at)}</small></li>)}</ul> : <p className="ax-muted">No messages.</p>}</Card></div></>
}

function MyPlan({ x }: { x: Ctx }) {
  const { d, c } = x, s = d.subscription, f = d.entitlements.features
  return <><Card title={d.entitlements.plan_name + ' plan'} action={<Status value={s.status}/>}><dl className="sb-facts">
    {s.trial_started_at && <div><dt>Free trial</dt><dd>{day(s.trial_started_at)} to {day(s.trial_ends_at)}</dd></div>}{s.period_start && <div><dt>Current period</dt><dd>{day(s.period_start)} to {s.period_end ? day(s.period_end) : 'no end date'}</dd></div>}
    <div><dt>Price</dt><dd>{s.basis === 'paid' ? `${money(s.price_paise, s.currency)} ${perLabel(s.interval, s.months)}, before tax` : s.basis === 'complimentary' ? 'Given by RADX' : 'No payment'}</dd></div>
    {s.next_paid && <div><dt>Next period</dt><dd>Already paid</dd></div>}<div><dt>Add-ons</dt><dd>{d.entitlements.addons.map(a => `${a.name}${a.quantity > 1 ? ` × ${a.quantity}` : ''}`).join(', ') || 'None'}</dd></div></dl></Card>
    <Card title="What is included"><div className="sb-modules">{c.modules.map(m => { const on = m.features.filter(y => f[y.key] && !y.planned); return on.length ? <section key={m.key}><b>{m.name}</b><ul>{on.map(y => <li key={y.key}><Check size={14}/>{y.name}</li>)}</ul></section> : null })}</div></Card>
    <Card title="Plan history">{d.changes.length ? <ul className="sb-rows">{d.changes.map((h, i) => <li key={i}><span>{CHANGE[h.type] ?? h.type}{h.to && `: ${h.to}`}</span><small>{day(h.at)}</small></li>)}</ul> : <p className="ax-muted">No changes yet.</p>}</Card></>
}

function Plans({ x }: { x: Ctx }) {
  const { c, d } = x, s = d.subscription
  const intervals = useMemo(() => ['monthly', 'quarterly', 'half_yearly', 'yearly', 'custom'].filter(i => c.plans.some(p => p.prices.some(q => q.interval === i))), [c])
  const [interval, setInterval] = useState(intervals.includes('yearly') ? 'yearly' : intervals[0] ?? 'monthly'), [compare, setCompare] = useState(false), [schedule, setSchedule] = useState<Plan | null>(null), [quote, setQuote] = useState<Plan | null>(null)
  const live = paidPlan(x), nowMonthly = s.months ? s.price_paise / s.months : 0
  const button = (p: Plan) => { const price = p.prices.find(q => q.interval === interval)
    if (p.code === d.entitlements.plan_code && s.status !== 'trial' && d.entitlements.has_access) return <button type="button" className="secondary-action" onClick={() => x.go(live ? 'renewal' : 'plan')}>Your plan</button>
    if (!p.prices.length) return <button type="button" className="secondary-action" onClick={() => setQuote(p)}>Ask for a price</button>
    if (!price) return <button type="button" className="secondary-action" disabled>Not sold {intervalLabel(interval).toLowerCase()}</button>
    if (live && monthly(price) < nowMonthly && ['active', 'cancellation_scheduled'].includes(s.status)) return s.pending?.plan_code === p.code ? <button type="button" className="secondary-action" disabled>Starts at renewal</button> : <button type="button" className="secondary-action" onClick={() => setSchedule(p)}>Switch at renewal</button>
    return <button type="button" className={p.recommended ? 'primary-action' : 'secondary-action'} onClick={() => x.buy({ type: 'plan', plan: p, interval })}>{live ? 'Upgrade' : 'Choose ' + p.name}</button> }
  if (!c.plans.length) return <Card><p className="ax-muted">No plans are on sale now. Contact RADX in Settings, RADX Support.</p></Card>
  return <><div className="sb-toolbar">{intervals.length > 0 && <div className="sb-seg" role="group" aria-label="Billing period">{intervals.map(i => <button key={i} type="button" aria-pressed={interval === i} onClick={() => setInterval(i)}>{intervalLabel(i)}</button>)}</div>}<button type="button" className="secondary-action" aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare ? 'Show plan cards' : 'Compare plans'}</button></div>
    {!compare ? <div className="sb-plans">{c.plans.map(p => { const Icon = ICON[p.icon] ?? Package, price = p.prices.find(q => q.interval === interval)
      return <article key={p.code} className={'sb-plan' + (p.recommended ? ' recommended' : '')}><header><Icon size={20}/><h3>{p.name}</h3>{p.recommended && <span className="sb-badge good">Recommended</span>}{p.labels.map(l => <span key={l} className="sb-badge info">{l}</span>)}</header><p>{p.description}</p>
        {price ? <div className="sb-price"><strong>{money(price.net_paise, p.currency)}</strong> <span>{perLabel(price.interval, price.months)}</span>{price.net_paise < price.list_paise && <small><s>{money(price.list_paise, p.currency)}</s> {price.discount_label}</small>}{price.negotiated && <small>Price agreed with your school</small>}{price.months > 1 && <small>{money(Math.round(monthly(price) / 100) * 100, p.currency)} a month</small>}</div>
          : <div className="sb-price"><strong className="sb-ask">{p.prices.length ? 'Choose another period' : 'Price from RADX'}</strong></div>}
        {button(p)}
        <ul>{c.limits.filter(l => !l.planned && l.key in p.limits && ['students', 'staff_accounts', 'storage_bytes', 'ai_requests_month'].includes(l.key) && p.limits[l.key] !== 0).map(l => <li key={l.key}><Check size={14}/>{amount(l.unit, p.limits[l.key])} {l.name.toLowerCase().replace('ai ', 'AI ')}</li>)}{p.highlights.map(h => <li key={h}><Check size={14}/>{h}</li>)}</ul></article> })}</div>
      : <div className="ax-card sb-compare"><table className="ax-table"><thead><tr><th>Included</th>{c.plans.map(p => <th key={p.code}>{p.name}</th>)}</tr></thead><tbody>
        <tr><th scope="row">Price, {intervalLabel(interval).toLowerCase()}</th>{c.plans.map(p => { const q = p.prices.find(y => y.interval === interval); return <td key={p.code}>{q ? money(q.net_paise, p.currency) : p.prices.length ? 'Not sold' : 'From RADX'}</td> })}</tr>
        {c.limits.filter(l => !l.planned).map(l => <tr key={l.key}><th scope="row">{l.name}</th>{c.plans.map(p => <td key={p.code}>{p.limits[l.key] === 0 ? 'None' : amount(l.unit, p.limits[l.key])}</td>)}</tr>)}
        {c.modules.map(m => { const shown = m.features.filter(f => !f.planned && c.plans.some(p => p.features[f.key])); return shown.length ? [<tr key={m.key} className="sb-group"><th scope="rowgroup" colSpan={c.plans.length + 1}>{m.name}</th></tr>, ...shown.map(f => <tr key={f.key}><th scope="row">{f.name}</th>{c.plans.map(p => <td key={p.code}>{p.features[f.key] ? <Check size={16} aria-label="Included"/> : <Minus size={16} className="sb-muted" aria-label="Not included"/>}</td>)}</tr>)] : null })}</tbody></table></div>}
    <p className="ax-muted">{c.gst_enabled ? 'Prices are before GST. ' : ''}You pay once for the period you choose. Nothing is charged automatically. SMS provider fees are separate.</p>
    {schedule && <Confirm title={`Switch to ${schedule.name} at renewal?`} label="Switch at renewal" onClose={() => setSchedule(null)} run={async () => { await rpc('schedule_plan_change', { p_school_id: x.schoolId, p_plan_code: schedule.code, p_interval: interval }); await x.reload(); x.push({ tone: 'success', title: 'Plan change scheduled', body: `You keep your current plan until ${day(s.period_end)}.` }) }}>
      <p>You keep your current plan until {day(s.period_end)}. Then you renew on {schedule.name}. Nothing is charged now.</p><LostFeatures x={x} plan={schedule}/></Confirm>}
    {quote && <QuoteDialog x={x} plan={quote} onClose={() => setQuote(null)}/>}</>
}
function LostFeatures({ x, plan }: { x: Ctx; plan: Plan }) {
  const lost = x.c.modules.flatMap(m => m.features).filter(f => !f.planned && x.d.entitlements.features[f.key] && !plan.features[f.key])
  const over = x.c.limits.filter(l => { const v = plan.limits[l.key], u = x.d.usage[l.key]?.used; return ['students', 'staff_records', 'staff_accounts', 'storage_bytes'].includes(l.key) && v !== null && v !== undefined && u !== null && u !== undefined && u > v })
  return <>{lost.length > 0 && <div className="sb-note warn"><AlertTriangle size={16}/><p><b>You will no longer have:</b> {lost.map(f => f.name).join(', ')}. Saved data, including school designs, is kept.</p></div>}
    {over.length > 0 && <div className="sb-note warn"><AlertTriangle size={16}/><p><b>You already use more than this plan allows:</b> {over.map(l => `${l.name} ${amount(l.unit, x.d.usage[l.key].used)} of ${amount(l.unit, plan.limits[l.key])}`).join(', ')}. Existing records stay, but you cannot add more.</p></div>}</>
}
function ManualDialog({ x, plan, summary, onClose }: { x: Ctx; plan: Plan; summary: string; onClose: () => void }) {
  const [ref, setRef] = useState('')
  return <Confirm title="Tell RADX about your payment" label="Send to RADX" onClose={onClose} run={async () => { const no = await rpc<string>('request_enterprise_quote', { p_school_id: x.schoolId, p_plan_code: plan.code, p_note: `Manual payment. ${summary}. Reference: ${ref.trim() || 'not paid yet'}` }); x.push({ tone: 'success', title: 'Sent to RADX', body: `Request number ${no}. Your plan starts after RADX has checked the payment.`, sticky: true }) }}>
    <p>{summary}</p><label>Bank reference (UTR), cheque or receipt number<input value={ref} maxLength={80} onChange={e => setRef(e.target.value)} placeholder="Leave empty if you have not paid yet"/></label></Confirm>
}
function QuoteDialog({ x, plan, onClose }: { x: Ctx; plan: Plan; onClose: () => void }) {
  const [note, setNote] = useState('')
  return <Confirm title={`Ask RADX about ${plan.name}`} label="Send request" onClose={onClose} run={async () => { const no = await rpc<string>('request_enterprise_quote', { p_school_id: x.schoolId, p_plan_code: plan.code, p_note: note }); x.push({ tone: 'success', title: 'Request sent to RADX', body: `Request number ${no}. This does not change your plan or charge you.`, sticky: true }) }}>
    <p>RADX will contact your school. Your plan does not change until you agree.</p><label>What do you need?<textarea rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="For example, number of students, campuses, or paying by bank transfer"/></label></Confirm>
}
function Confirm({ title, children, label, danger, disabled, run, onClose }: { title: string; children: ReactNode; label: string; danger?: boolean; disabled?: boolean; run: () => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <div className="ax-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}><div className="ax-modal" role="dialog" aria-modal="true" aria-label={title}><header><h3>{title}</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16}/></button></header>{children}{error && <p className="ax-error-text" role="alert">{error}</p>}
    <footer><button type="button" className="secondary-action" onClick={onClose}>Go back</button><button type="button" className={danger ? 'ax-danger-button' : 'primary-action'} disabled={busy || disabled} onClick={async () => { setBusy(true); setError(''); try { await run(); onClose() } catch (e) { setError((e as Error).message); setBusy(false) } }}>{busy ? 'Please wait…' : label}</button></footer></div></div>
}

function Usage({ x }: { x: Ctx }) {
  const keys = x.c.limits.filter(l => !l.planned && l.key !== 'campuses' && !(x.d.usage[l.key]?.limit === 0 && !x.d.usage[l.key]?.used)).map(l => l.key)
  const [ai, setAi] = useState<{ ai_by_kind: { kind: string; requests: number }[]; ai_resets_at: string } | null>(null)
  useEffect(() => { rpc<typeof ai>('get_subscription_usage', { p_school_id: x.schoolId }).then(setAi).catch(() => {}) }, [x.schoolId])
  return <><Card title="What your school uses"><UsageBars x={x} keys={keys}/><p className="ax-muted">Students who left or were transferred are not counted. Counts are live.</p></Card>
    {ai && ai.ai_by_kind.length > 0 && <Card title="AI use this month"><ul className="sb-rows">{ai.ai_by_kind.map(k => <li key={k.kind}><span>{k.kind.replace(/_/g, ' ')}</span><b>{k.requests.toLocaleString('en-IN')} requests</b></li>)}</ul><p className="ax-muted">The AI allowance starts again on {day(ai.ai_resets_at)}.</p></Card>}
    <Card title="Need more?"><p className="ax-muted">Add storage or AI use without changing your plan, or move to a bigger plan.</p><div className="ax-row-actions"><button type="button" className="secondary-action" onClick={() => x.go('addons')}>See add-ons</button><button type="button" className="secondary-action" onClick={() => x.go('plans')}>See plans</button></div></Card></>
}

function Addons({ x }: { x: Ctx }) {
  const { c, d } = x, can = ['active', 'cancellation_scheduled'].includes(d.subscription.status) && !!d.subscription.period_end && !!d.subscription.interval
  const mine = d.entitlements.addons
  return <>{mine.length > 0 && <Card title="Your add-ons"><ul className="sb-rows">{mine.map(a => <li key={a.code}><span>{a.name}{a.quantity > 1 && ` × ${a.quantity}`}</span><small>{a.ends_at ? `until ${day(a.ends_at)}` : 'no end date'}</small></li>)}</ul></Card>}
    {!can && <div className="sb-note"><Info size={16}/><p>Add-ons can be bought while a paid plan is active. You can also add them when you buy a plan.</p></div>}
    {c.addons.length ? <div className="sb-plans">{c.addons.map(a => { const fits = !a.eligible_plan_codes.length || a.eligible_plan_codes.includes(d.entitlements.plan_code), has = mine.some(m => m.code === a.code)
      return <article key={a.code} className="sb-plan"><header><Plus size={18}/><h3>{a.name}</h3></header><p>{a.description}</p><div className="sb-price"><strong>{a.monthly_price_paise === null ? 'Price from RADX' : money(a.monthly_price_paise, a.currency)}</strong>{a.monthly_price_paise !== null && <span> a month</span>}</div>
        <button type="button" className="secondary-action" disabled={!can || !fits || has || a.monthly_price_paise === null} onClick={() => x.buy({ type: 'addon', addon: a })}>{has ? 'Already added' : fits ? 'Add' : 'Not for your plan'}</button></article> })}</div> : <Card><p className="ax-muted">No add-ons are on sale now.</p></Card>}</>
}

function Invoices({ x }: { x: Ctx }) {
  const { d } = x, [q, setQ] = useState(''), rows = d.invoices.filter(i => `${i.invoice_no} ${day(i.issued_at)}`.toLowerCase().includes(q.toLowerCase()))
  const PAY: Record<string, string> = { captured: 'Received', failed: 'Failed', refunded: 'Refunded', partially_refunded: 'Partly refunded', authorized: 'Being confirmed' }
  return <><Card title="Invoices" action={d.invoices.length > 5 && <input type="search" className="sb-search" placeholder="Search invoices" aria-label="Search invoices" value={q} onChange={e => setQ(e.target.value)}/>}>
    {rows.length ? <div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Number</th><th>Date</th><th>Type</th><th>Total</th><th/></tr></thead><tbody>{rows.map(i => <tr key={i.id}><td>{i.invoice_no}</td><td>{day(i.issued_at)}</td><td>{i.doc_type === 'invoice' ? 'Invoice' : 'Credit note'}</td><td>{money(i.total_paise, i.currency)}</td><td className="ax-cell-actions"><button type="button" className="ax-link-button" onClick={() => printInvoice(i)} aria-label={`Download ${i.invoice_no}`}><Download size={14}/> <span className="sb-wide">Download PDF</span></button></td></tr>)}</tbody></table></div> : <p className="ax-muted">{q ? 'No invoice matches.' : 'No invoices yet. You get one after each payment.'}</p>}
    {rows.length > 0 && <p className="ax-muted">Download opens the print window. Choose “Save as PDF”.</p>}</Card>
    <Card title="Payments">{d.payments.length ? <div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Date</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead><tbody>{d.payments.map(p => <tr key={p.id}><td>{day(p.created_at)}</td><td>{money(p.amount_paise, p.currency)}</td><td>{p.needs_review ? 'RADX is checking' : PAY[p.status] ?? p.status}{p.status === 'failed' && p.failure_reason && <small className="ax-muted ax-block">{p.failure_reason}</small>}</td><td className="ax-mono">{p.reference}</td></tr>)}</tbody></table></div> : <p className="ax-muted">No payments yet.</p>}</Card>
    <Card title="Billing details"><ProfileForm x={x} onSaved={() => x.push({ tone: 'success', title: 'Billing details saved', body: 'They appear on future invoices.' })}/></Card></>
}
function ProfileForm({ x, onSaved, submit = 'Save details' }: { x: Ctx; onSaved: () => void; submit?: string }) {
  const [f, setF] = useState<Profile>({ ...x.d.default_profile, gstin: null, phone: null, ...x.d.billing_profile }), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const field = (k: keyof Profile, label: string, required = false, extra: Record<string, unknown> = {}) => <label>{label}{!required && ' (optional)'}<input value={f[k] ?? ''} required={required} onChange={e => setF({ ...f, [k]: e.target.value })} {...extra}/></label>
  return <form className="ax-form-grid" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { await rpc('save_billing_profile', { p_school_id: x.schoolId, p_profile: f }); await x.reload(); onSaved() } catch (er) { const m = (er as Error).message; setError(/gstin/i.test(m) ? 'Check the GSTIN. It has 15 letters and numbers.' : /violates check/i.test(m) ? 'Check the details and try again.' : m) } finally { setBusy(false) } }}>
    {field('legal_name', 'Name on the invoice', true, { minLength: 2, maxLength: 160 })}{field('gstin', 'School GSTIN', false, { pattern: '[0-9]{2}[A-Za-z0-9]{13}', maxLength: 15, title: '15 letters and numbers' })}{field('address', 'Address', true, { minLength: 5, maxLength: 400 })}{field('state', 'State', true, { maxLength: 60 })}{field('pincode', 'Pincode', false, { pattern: '[0-9]{6}', inputMode: 'numeric', title: '6 digits' })}{field('email', 'Billing email', false, { type: 'email' })}{field('phone', 'Phone', false, { type: 'tel', pattern: '[0-9+ \\-]{7,20}' })}
    {error && <p className="ax-error-text ax-span-2" role="alert">{error}</p>}<div className="ax-span-2 ax-row-actions"><button type="submit" className="primary-action" disabled={busy}>{busy ? 'Saving…' : submit}</button></div></form>
}

function Renewal({ x }: { x: Ctx }) {
  const { d, c } = x, s = d.subscription, [cancel, setCancel] = useState(false), [reason, setReason] = useState(''), [undo, setUndo] = useState(false)
  const current = c.plans.find(p => p.code === (s.pending?.plan_code ?? d.entitlements.plan_code)), open = s.renewal_opens_at && new Date(s.renewal_opens_at) <= new Date()
  const own: Plan | null = current ?? (s.interval ? { code: d.entitlements.plan_code, name: d.entitlements.plan_name, prices: [] as Plan['prices'] } as Plan : null)
  if (!paidPlan(x)) return <Card title="Renewal"><p>{headline(x)}</p>{!['suspended'].includes(s.status) && !(s.status === 'active' && !s.period_end) && <button type="button" className="primary-action" onClick={() => x.go('plans')}>Choose a plan</button>}</Card>
  return <><Card title="Renewal" action={<Status value={s.status}/>}><p>{headline(x)}</p>
    {s.next_paid ? <div className="sb-note good"><CheckCircle2 size={16}/><p>The next period is already paid. There is nothing to do.</p></div> : <>
      <p className="ax-muted">Renewal is never charged automatically. {open ? 'You can renew now. The new period starts when the current one ends, so you lose no days.' : `You can renew from ${day(s.renewal_opens_at)}.`}{s.renewal_price_paise !== null && !s.pending && ` Price: ${money(s.renewal_price_paise, s.currency)} ${perLabel(s.interval, s.months)}, before tax.`}</p>
      <button type="button" className="primary-action" disabled={!open || !own} onClick={() => own && x.buy({ type: 'plan', plan: own, interval: s.pending?.interval ?? s.interval ?? 'monthly' })}>Renew</button></>}</Card>
    {s.pending && <Card title="Planned change"><p>{s.pending.plan_name}, {intervalLabel(s.pending.interval).toLowerCase()}, starts at your next renewal{s.pending.source === 'radx' ? '. RADX announced this change' : ''}.</p>{s.pending.source === 'school' && <button type="button" className="secondary-action" onClick={() => setUndo(true)}>Keep my current plan</button>}</Card>}
    <Card title={s.status === 'cancellation_scheduled' ? 'Cancellation' : 'Stop the subscription'}>{s.status === 'cancellation_scheduled' ? <><p>You asked to stop on {day(s.cancel_requested_at)}. Your plan works until {day(s.period_end)}.</p><button type="button" className="primary-action" onClick={() => rpc('set_subscription_cancellation', { p_school_id: x.schoolId, p_cancel: false }).then(() => { void x.reload(); x.push({ tone: 'success', title: 'Your subscription continues' }) }, e => x.push({ tone: 'error', title: 'Not changed', body: e.message }))}>Keep my subscription</button></>
      : <><p className="ax-muted">Your plan works until {day(s.period_end)}, then stops. School data is kept and stays readable.</p><button type="button" className="ax-danger-button" disabled={s.status !== 'active' || s.next_paid} onClick={() => setCancel(true)}>Cancel subscription</button></>}</Card>
    {cancel && <Confirm danger title="Cancel your subscription?" label="Cancel subscription" onClose={() => setCancel(false)} run={async () => { await rpc('set_subscription_cancellation', { p_school_id: x.schoolId, p_cancel: true, p_reason: reason }); await x.reload() }}><p>Everything works until {day(s.period_end)}. After that you can see your data but not add or change records. You can change your mind before that date.</p><label>Why are you leaving? (optional)<textarea rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)}/></label></Confirm>}
    {undo && <Confirm title="Keep your current plan?" label="Keep current plan" onClose={() => setUndo(false)} run={async () => { await rpc('schedule_plan_change', { p_school_id: x.schoolId, p_plan_code: null, p_interval: null }); await x.reload() }}><p>The planned change to {s.pending?.plan_name} is removed.</p></Confirm>}</>
}

function Checkout({ x, choice, onClose }: { x: Ctx; choice: Choice; onClose: () => void }) {
  const { c, d } = x, isAddon = choice.type === 'addon'
  const [interval, setInterval] = useState(isAddon ? '' : choice.interval), [qty, setQty] = useState<Record<string, number> | null>(isAddon ? { [choice.addon.code]: 1 } : null)
  const [quote, setQuote] = useState<Quote | null>(null), [error, setError] = useState(''), [ready, setReady] = useState<boolean | null>(null), [test, setTest] = useState(false)
  const [agree, setAgree] = useState(false), [busy, setBusy] = useState(''), [payError, setPayError] = useState(''), [result, setResult] = useState<PayResult | null>(null), [editProfile, setEditProfile] = useState(!d.billing_profile), [ask, setAsk] = useState(false)
  const picks: AddonPick[] | null = qty && Object.entries(qty).filter(([, n]) => n > 0).map(([code, quantity]) => ({ code, quantity }))
  const key = JSON.stringify(picks)
  useEffect(() => { window.scrollTo({ top: 0 }) }, [!!result])
  const ways = c.payment_methods ?? { gateway: true, manual: true, details: '' }, [manual, setManual] = useState(false)
  const online = ways.gateway && ready !== false, byHand = ways.manual && (manual || !online)
  useEffect(() => { if (ways.gateway) checkout<{ ready: boolean; test_mode: boolean }>('config').then(r => { setReady(r.ready); setTest(r.test_mode) }, () => setReady(false)) }, [ways.gateway])
  useEffect(() => { if (result) return; let on = true; setError(''); setAgree(false) // keep the paid quote on the result screen
    rpc<Quote>('calculate_subscription_price', { p_school_id: x.schoolId, p_plan_code: isAddon ? null : choice.plan.code, p_interval: isAddon ? null : interval, p_addons: JSON.parse(key), p_kind: isAddon ? 'addon' : null }).then(r => { if (on) setQuote(r) }, e => { if (on) { setQuote(null); setError(e.message) } })
    return () => { on = false } }, [interval, key, d.billing_profile])
  // A payment the bank confirms late still activates the plan through Razorpay's signed message; look again a few times.
  useEffect(() => { if (result?.status !== 'pending') return; let n = 0; const t = window.setInterval(async () => { const s = await x.reload() as SchoolSubscription | null; if (s && s.payments[0]?.status === 'captured' && !s.payments[0].needs_review && s.payments[0].id !== d.payments[0]?.id) { setResult({ status: 'activated' }); window.clearInterval(t) } if (++n >= 10) window.clearInterval(t) }, 6000); return () => window.clearInterval(t) }, [result?.status])
  const start = async () => { setPayError(''); setBusy('Opening payment…')
    try { const r = await pay(x.schoolId, isAddon ? { kind: 'addon', addons: picks ?? [] } : { plan_code: choice.plan.code, interval, ...(picks ? { addons: picks } : {}) }, { email: d.billing_profile?.email, contact: d.billing_profile?.phone }, () => setBusy('Confirming your payment…'))
      if (r.status !== 'closed') { setResult(r); if (r.status === 'activated') void x.reload() } } catch (e) { setPayError((e as Error).message) } finally { setBusy('') } }
  if (result) { const ok = result.status === 'activated', inv = ok ? d.invoices[0] : null
    return <section className="ax-card sb-result" role="status">{ok ? <CheckCircle2 size={44} className="sb-good"/> : <Clock size={44} className="sb-warn"/>}<h2>{ok ? 'Payment received' : result.status === 'review' ? 'RADX is checking your payment' : 'Confirming your payment'}</h2><p>{ok ? (quote?.kind === 'renewal' || (quote && new Date(quote.period_start) > new Date()) ? `Your ${quote.plan_name} period starts on ${day(quote.period_start)}.` : isAddon ? `${choice.addon.name} is active.` : `Your ${quote?.plan_name} plan is active.`) : result.message}</p>
      <div className="ax-row-actions">{inv && <button type="button" className="secondary-action" onClick={() => printInvoice(inv)}><Download size={15}/> Download invoice</button>}<button type="button" className="primary-action" onClick={() => x.go('overview')}>Go to overview</button></div></section> }
  const prices = isAddon ? [] : choice.plan.prices
  const usable = isAddon ? [] : c.addons.filter(a => a.monthly_price_paise !== null && (!a.eligible_plan_codes.length || a.eligible_plan_codes.includes(choice.plan.code)) && a.allowed_intervals.includes(interval))
  const chosen = (code: string) => qty ? qty[code] ?? 0 : quote?.kind === 'renewal' || quote?.kind === 'upgrade' ? d.entitlements.addons.find(a => a.code === code && a.basis === 'paid')?.quantity ?? 0 : 0
  const step = (code: string, n: number) => setQty({ ...(qty ?? Object.fromEntries(usable.map(a => [a.code, chosen(a.code)]))), [code]: n })
  return <div className="sb-checkout"><div className="ax-stack"><button type="button" className="ax-link-button" onClick={onClose}><ArrowLeft size={15}/> Back</button><h2>{isAddon ? choice.addon.name : quote?.kind === 'renewal' ? `Renew ${choice.plan.name}` : quote?.kind === 'upgrade' ? `Upgrade to ${choice.plan.name}` : `Buy ${choice.plan.name}`}</h2>
      {prices.length > 1 && <Card title="1. Billing period"><div className="sb-options">{prices.map(p => <label key={p.interval} className={interval === p.interval ? 'on' : ''}><input type="radio" name="interval" checked={interval === p.interval} onChange={() => setInterval(p.interval)}/><span><b>{intervalLabel(p.interval)}</b><small>{money(p.net_paise)}{p.months > 1 && `, ${money(Math.round(monthly(p) / 100) * 100)} a month`}</small></span></label>)}</div></Card>}
      {isAddon ? choice.addon.max_quantity > 1 && <Card title="Quantity"><Stepper label={choice.addon.name} value={qty?.[choice.addon.code] ?? 1} min={1} max={choice.addon.max_quantity} onChange={n => setQty({ [choice.addon.code]: n })}/></Card>
        : usable.length > 0 && <Card title={`${prices.length > 1 ? '2. ' : ''}Add-ons (optional)`}><ul className="sb-rows">{usable.map(a => <li key={a.code}><span><b>{a.name}</b><small className="ax-block ax-muted">{a.description} {money(a.monthly_price_paise)} a month</small></span><Stepper label={a.name} value={chosen(a.code)} min={0} max={a.max_quantity} onChange={n => step(a.code, n)}/></li>)}</ul></Card>}
      <Card title="Billing details" action={!editProfile && <button type="button" className="ax-link-button" onClick={() => setEditProfile(true)}>Change</button>}>{editProfile ? <ProfileForm x={x} submit="Save and continue" onSaved={() => setEditProfile(false)}/> : <p>{d.billing_profile?.legal_name}<br/><span className="ax-muted">{d.billing_profile?.address}, {d.billing_profile?.state}{d.billing_profile?.gstin && `, GSTIN ${d.billing_profile.gstin}`}</span></p>}</Card></div>
    <aside className="ax-card sb-summary"><h3>Summary</h3>{error ? <div className="sb-note warn" role="alert"><AlertTriangle size={16}/><p>{error}</p></div> : !quote ? <p className="ax-muted" role="status">Calculating…</p> : <>
      <dl>{quote.lines.map((l, i) => <div key={i}><dt>{l.name}{l.quantity > 1 && ` × ${l.quantity}`}<small>{l.prorated ? `until ${day(quote.period_end)}` : `${l.months} month${l.months === 1 ? '' : 's'}`}</small></dt><dd>{money(l.amount_paise)}</dd></div>)}
        {quote.discount_paise > 0 && <div><dt>{quote.discount_label || 'Discount'}</dt><dd>−{money(quote.discount_paise)}</dd></div>}{quote.credit_paise > 0 && <div><dt>Credit for unused days</dt><dd>−{money(quote.credit_paise)}</dd></div>}
        {quote.tax.tax_paise > 0 && <div><dt>{quote.tax.note} {quote.tax.rate_bp / 100}%</dt><dd>{money(quote.tax.tax_paise)}</dd></div>}<div className="sb-total"><dt>Total to pay</dt><dd>{money(quote.total_paise)}</dd></div></dl>
      <p className="ax-muted">Covers {day(quote.period_start)} to {day(quote.period_end)}.{quote.kind === 'purchase' && d.subscription.status === 'trial' && new Date(quote.period_start) > new Date() && ' It starts after your free trial, so you keep your trial days.'}</p>
      {quote.warnings.length > 0 && <div className="sb-note warn"><AlertTriangle size={16}/><p>You already use more than this plan allows: {quote.warnings.map(w => `${w.name.toLowerCase()} ${amount(w.unit, w.used)} of ${amount(w.unit, w.limit)}`).join(', ')}. Existing records stay, but you cannot add more.</p></div>}
      {online && ways.manual && <fieldset className="sb-ways"><legend>How do you want to pay?</legend><div className="sb-options">{([[false, 'Pay online', 'Starts at once'], [true, 'Pay RADX directly', 'Bank transfer, UPI, cheque or cash']] as const).map(([v, l, h]) => <label key={l} className={manual === v ? 'on' : ''}><input type="radio" name="way" checked={manual === v} disabled={!!busy} onChange={() => setManual(v)}/><span><b>{l}</b><small>{h}</small></span></label>)}</div></fieldset>}
      {!online && !byHand ? <div className="sb-note"><Info size={16}/><p>RADX is not taking payments here at the moment. Contact RADX in Settings, RADX Support.</p></div> : byHand ? <>
        <div className="sb-note"><Building2 size={16}/><p><b>Pay {money(quote.total_paise)} to RADX by bank transfer, UPI, cheque or cash.</b>{ways.details ? <span className="sb-details">{ways.details}</span> : ' RADX will send you the payment details.'}</p></div>
        <p className="ax-muted">{isAddon ? 'The add-on' : 'Your plan'} starts after RADX has checked that the money arrived.</p>
        {isAddon ? <p className="ax-muted">Then write to RADX in Settings, RADX Support, with the payment reference.</p> : <button type="button" className="primary-action sb-pay" disabled={editProfile} onClick={() => setAsk(true)}>Tell RADX</button>}
        {editProfile && !isAddon && <p className="ax-muted">Save your billing details to continue.</p>}</> : <>
        {test && <div className="sb-note warn"><Info size={16}/><p>Test mode. No real money is taken.</p></div>}
        <label className="ax-check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)}/> I approve this one-time payment of {money(quote.total_paise)} for my school.</label>
        <button type="button" className="primary-action sb-pay" disabled={!agree || !!busy || ready === null || editProfile} onClick={() => void start()}>{busy || `Pay ${money(quote.total_paise)}`}</button>
        {editProfile && <p className="ax-muted">Save your billing details to continue.</p>}{payError && <div className="sb-note bad" role="alert"><XCircle size={16}/><p><b>Payment did not go through.</b> {payError} Nothing was activated. You can try again.</p></div>}
        <p className="ax-muted sb-secure"><ShieldCheck size={14}/> Paid securely through Razorpay. Acadamix never sees your card details.</p></>}</>}</aside>
    {ask && !isAddon && quote && <ManualDialog x={x} plan={choice.plan} summary={`${choice.plan.name}, ${intervalLabel(interval).toLowerCase()}, ${money(quote.total_paise)}`} onClose={() => setAsk(false)}/>}</div>
}
function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return <span className="sb-stepper"><button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={14}/></button><output aria-label={`${label} quantity`}>{value}</output><button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={14}/></button></span>
}
