import { useEffect, useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { fmtDate } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Card, ErrorState, Note, PageHeader, PageLoading } from '../../components/ui'
import { Field, GB, money, MoneyInput, toast, useAsk } from '../subscriptions/shared'
import { gb, monthName, usageAction } from './shared'

type Rule = { id: number; effective_month: string; price_paise_per_gb: number; minimum_bill_paise: number; gst_rate_bp: number; billing_cycle: string; included_by_plan: Record<string, number>; reason: string; created_at: string }
type Settings = { info_percent: number; high_percent: number; critical_percent: number; limit_policy: string; grace_days: number; grace_extra_percent: number; large_upload_bytes: number; auto_invoices: boolean; invoice_due_days: number; billing_starts_on: string }
type Data = { rules: Rule[]; current_terms: Rule; settings: Settings; gst_enabled: boolean; plans: { code: string; name: string; storage_bytes: number | null; unlimited: boolean }[] }

export function PricingRules() {
  const { can } = useAuth(), manage = can('billing.manage')
  const { data: d, error, loading, reload } = useApi<Data>('usage.billing')
  return <><PageHeader title="Pricing and alerts" description="A price change never touches an invoice that was already made." /><ErrorState error={error} retry={reload} />{loading && !d ? <PageLoading /> : d && <><Prices d={d} manage={manage} reload={reload} key={`p${d.rules[0]?.id}`} /><Alerts s={d.settings} manage={manage} reload={reload} /></>}</>
}

function Prices({ d, manage, reload }: { d: Data; manage: boolean; reload: () => Promise<void> }) {
  const latest = d.rules[0] ?? d.current_terms, planned = latest.id !== d.current_terms.id
  const [price, setPrice] = useState<number | null>(latest.price_paise_per_gb), [min, setMin] = useState<number | null>(latest.minimum_bill_paise), [gst, setGst] = useState(String(latest.gst_rate_bp / 100)), [cycle, setCycle] = useState(latest.billing_cycle), [start, setStart] = useState('next_month')
  const [inc, setInc] = useState<Record<string, string>>(Object.fromEntries(Object.entries(latest.included_by_plan).map(([k, v]) => [k, String(v / GB)])))
  const [ask, dialog] = useAsk()
  const save = () => {
    const included = Object.fromEntries(Object.entries(inc).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Math.round(Number(v) * GB)]))
    const lower = d.plans.filter((p) => included[p.code] !== undefined && p.storage_bytes !== null && included[p.code] < p.storage_bytes)
    ask({ title: 'Save new storage terms', confirmLabel: 'Save terms', description: <>Extra storage costs {money(price)} per GB a month from {start === 'this_month' ? 'this month' : 'next month'}. Schools with extra storage are told.{lower.length > 0 && <Note tone="warn">Schools on {lower.map((p) => p.name).join(', ')} start paying for storage that their package shows as included. Agree this with them first.</Note>}</>,
      run: async (reason) => { if (price === null || Object.values(included).some((v) => !Number.isFinite(v) || v < 0) || !Number.isFinite(Number(gst))) throw new Error('Check the price, tax and included storage.')
        await usageAction('set_terms', { price_paise_per_gb: price, minimum_bill_paise: min ?? 0, gst_rate_bp: Math.round(Number(gst) * 100), billing_cycle: cycle, included_by_plan: included, start }, reason); toast('Storage terms saved'); await reload() } })
  }
  return <Card title="Price of extra storage" subtitle={`Now: ${money(d.current_terms.price_paise_per_gb)} per GB a month.${planned ? ` From ${monthName(latest.effective_month)}: ${money(latest.price_paise_per_gb)}.` : ''}`}>
    <fieldset disabled={!manage} className="plain"><div className="form-4"><Field label="Price per GB a month"><MoneyInput label="Price per GB" value={price} onChange={setPrice} /></Field><Field label="Minimum monthly bill" hint="Only when there is extra use"><MoneyInput label="Minimum bill" value={min} onChange={setMin} /></Field>
      <Field label="GST rate (%)" hint={d.gst_enabled ? 'Added to invoices' : 'GST is off until the RADX tax details are saved in Trial and rules'}><input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} /></Field><Field label="Invoice every"><select value={cycle} onChange={(e) => setCycle(e.target.value)}><option value="monthly">Month</option><option value="quarterly">Quarter</option></select></Field></div>
      <h4>Included storage by package (GB)</h4><p className="muted small">Leave empty to include everything the package offers.</p>
      <div className="form-4">{d.plans.map((p) => <Field key={p.code} label={p.name} hint={p.unlimited ? 'Package: unlimited' : `Package: ${gb(p.storage_bytes)}`}><input inputMode="decimal" placeholder={p.storage_bytes ? String(p.storage_bytes / GB) : ''} value={inc[p.code] ?? ''} onChange={(e) => setInc({ ...inc, [p.code]: e.target.value })} /></Field>)}</div>
      {manage && <div className="row-end mt"><select aria-label="Starts" value={start} onChange={(e) => setStart(e.target.value)}><option value="next_month">Starts next month</option><option value="this_month">Starts this month (only if cheaper)</option></select><button className="btn btn-primary" onClick={save}>Save terms</button></div>}</fieldset>
    <Note>The bill is the average use of all days in the month, minus included storage. Use above a school's approved limit is not billed.</Note>
    <h4>History</h4><ul className="list">{d.rules.map((r) => <li key={r.id}><span>From {r.effective_month < '2021' ? 'the start' : monthName(r.effective_month)}: {money(r.price_paise_per_gb)} per GB<small className="muted block">{r.reason}</small></span><small className="muted">{fmtDate(r.created_at)}</small></li>)}</ul>{dialog}</Card>
}

function Alerts({ s, manage, reload }: { s: Settings; manage: boolean; reload: () => Promise<void> }) {
  const [f, setF] = useState(s), [ask, dialog] = useAsk()
  useEffect(() => setF(s), [s])
  const num = (k: keyof Settings, label: string, hint?: string) => <Field label={label} hint={hint}><input type="number" min={0} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} /></Field>
  const changed = Object.fromEntries((Object.keys(s) as (keyof Settings)[]).filter((k) => f[k] !== s[k]).map((k) => [k, f[k]]))
  return <Card title="Alerts and limits" subtitle="RADX and the school Admin are both told at each step."><fieldset disabled={!manage} className="plain">
    <div className="form-4">{num('info_percent', 'Information at (%)')}{num('high_percent', 'High usage at (%)')}{num('critical_percent', 'Critical at (%)')}<Field label="Limit reached at (%)"><input value="100" disabled /></Field>
      <Field label="When the limit is reached"><select value={f.limit_policy} onChange={(e) => setF({ ...f, limit_policy: e.target.value })}><option value="block_after_grace">Pause uploads after the grace period</option><option value="never_block">Never pause uploads</option></select></Field>{num('grace_days', 'Grace period (days)')}{num('grace_extra_percent', 'Room above the limit (%)', 'During the grace period')}
      <Field label="Large upload from (MB)"><input type="number" min={1} value={f.large_upload_bytes / 1048576} onChange={(e) => setF({ ...f, large_upload_bytes: Math.round(Number(e.target.value) * 1048576) })} /></Field>
      <Field label="Monthly invoices"><select value={f.auto_invoices ? 'on' : 'off'} onChange={(e) => setF({ ...f, auto_invoices: e.target.value === 'on' })}><option value="on">Made automatically</option><option value="off">Made by hand</option></select></Field>{num('invoice_due_days', 'Days to pay')}</div>
    {manage && <div className="row-end mt"><button className="btn btn-primary" disabled={!Object.keys(changed).length} onClick={() => ask({ title: 'Save alerts and limits', confirmLabel: 'Save', run: async (r) => { await usageAction('update_settings', changed, r); toast('Alerts and limits saved'); await reload() } })}>Save</button></div>}</fieldset>
    <Note>Files are never deleted when a limit is reached. Schools in monitor mode are never blocked. The first month that is billed is {monthName(s.billing_starts_on)}.</Note>{dialog}</Card>
}
