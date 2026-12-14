import { useEffect, useState } from 'react'
import { CalendarClock, CheckCircle2, ShieldCheck, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { billingLabel, formatBytes, formatDate, formatInr, planState, readableError, type PlanCatalog, type SubscriptionRequest, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const id = window.setInterval(() => setNow(new Date()), intervalMs); return () => window.clearInterval(id) }, [intervalMs])
  return now
}

const countdown = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(total / 86400), h = Math.floor(total % 86400 / 3600), m = Math.floor(total % 3600 / 60), s = total % 60
  return { d, h, m, s }
}

export default function PlanSubscription({ schoolId, tenant, pushNotice }: Shared) {
  const now = useNow()
  const [catalog, setCatalog] = useState<PlanCatalog[]>([])
  const [requests, setRequests] = useState<SubscriptionRequest[]>([])
  const [userCount, setUserCount] = useState<number | null>(null)
  const [choose, setChoose] = useState<PlanCatalog | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    const [planResult, requestResult, usersResult] = await Promise.all([
      supabase.from('acadamix_plan_catalog').select('*').order('sort_order'),
      supabase.from('school_subscription_requests').select('*').eq('school_id', schoolId).eq('request_type', 'plan_change').order('created_at', { ascending: false }).limit(10),
      supabase.from('school_user_roles').select('id', { count: 'exact', head: true }).eq('school_id', schoolId),
    ])
    if (planResult.error) { setError(readableError(planResult.error)); return }
    setError('')
    setCatalog((planResult.data || []) as PlanCatalog[])
    setRequests((requestResult.data || []) as SubscriptionRequest[])
    setUserCount(usersResult.count ?? null)
  }
  useEffect(() => { void load() }, [schoolId])

  if (!tenant) return <div className="ax-card ax-skeleton">Loading plan…</div>
  if (error) return <div className="ax-card"><p className="ax-error-text">{error}</p></div>

  const plan = catalog.find(p => p.plan_code === tenant.plan_code) || null
  const state = planState(tenant, now)
  const left = state.msLeft !== null ? countdown(state.msLeft) : null
  const start = state.isTrial ? tenant.trial_started_at : tenant.subscription_started_at
  const pending = requests.find(r => r.status === 'pending')
  const storageLimit = plan?.storage_limit_bytes ? Number(plan.storage_limit_bytes) + Number(tenant.storage_extra_bytes || 0) : null
  const trialTotalMs = tenant.trial_started_at && tenant.trial_ends_at ? new Date(tenant.trial_ends_at).getTime() - new Date(tenant.trial_started_at).getTime() : null
  const trialPct = state.isTrial && trialTotalMs && state.msLeft !== null ? Math.max(0, Math.min(100, 100 - state.msLeft / trialTotalMs * 100)) : null

  const requestPlan = async () => {
    if (!choose || !confirmed) return
    setBusy(true)
    const { data, error: rpcError } = await supabase.rpc('request_subscription_change', { p_school_id: schoolId, p_request_type: 'plan_change', p_storage_package_id: null, p_plan_code: choose.plan_code, p_confirmed: true })
    setBusy(false)
    if (rpcError) { pushNotice({ tone: 'error', title: 'Plan change not requested', body: readableError(rpcError) }); return }
    setChoose(null); setConfirmed(false); await load()
    pushNotice({ tone: 'success', title: 'Plan change request submitted', body: `Request token ${(data as SubscriptionRequest).request_token}. The plan changes only after Acadamix confirms billing.`, action: { label: 'View details', section: 'Audit Log' }, sticky: true })
  }

  return <div className="ax-stack">
    <section className={'ax-card ax-plan-hero' + (state.expired ? ' is-expired' : state.isTrial ? ' is-trial' : '')}>
      <div className="ax-plan-title">
        <div>
          {state.isTrial && !state.expired && <span className="ax-badge ax-badge-trial">FREE TRIAL</span>}
          {state.expired && <span className="ax-badge ax-badge-expired">{state.isTrial ? 'TRIAL EXPIRED' : 'EXPIRED'}</span>}
          {!state.isTrial && !state.expired && <span className={'ax-status ax-status-' + tenant.plan_status}>{state.label}</span>}
          <h3>{plan?.display_name || tenant.plan_code || 'No plan selected'} plan</h3>
          <p className="ax-muted">{plan?.description || '—'}</p>
        </div>
        {left && !state.expired && <div className="ax-countdown" aria-label="Time remaining">
          <div><b>{left.d}</b><span>days</span></div><div><b>{String(left.h).padStart(2, '0')}</b><span>hrs</span></div><div><b>{String(left.m).padStart(2, '0')}</b><span>min</span></div><div><b>{String(left.s).padStart(2, '0')}</b><span>sec</span></div>
        </div>}
      </div>
      {state.isTrial && state.end && <p className="ax-plan-line"><CalendarClock size={15} /> {state.expired ? `Your trial ended on ${formatDate(state.end.toISOString())}.` : `Your trial ends on ${formatDate(state.end.toISOString())}.`}</p>}
      {trialPct !== null && <div className="ax-meter"><i className={state.daysLeft !== null && state.daysLeft <= 3 ? 'danger' : state.daysLeft !== null && state.daysLeft <= 7 ? 'warning' : ''} style={{ width: trialPct + '%' }} /></div>}
      <div className="ax-stat-grid">
        <div className="ax-stat"><span>Plan status</span><b>{state.label}</b></div>
        <div className="ax-stat"><span>{state.isTrial ? 'Trial start date' : 'Subscription start'}</span><b>{formatDate(start)}</b></div>
        <div className="ax-stat"><span>{state.isTrial ? 'Trial expiry date' : 'Subscription expiry'}</span><b>{formatDate(state.end?.toISOString() || null)}</b></div>
        <div className="ax-stat"><span>Remaining</span><b>{!left ? '—' : state.expired ? '0 days' : `${left.d} day${left.d === 1 ? '' : 's'}`}</b>{left && !state.expired && <small>and {left.h} hr {left.m} min</small>}</div>
        <div className="ax-stat"><span>Exact {state.isTrial ? 'trial' : 'plan'} completion</span><b className="ax-small-b">{formatDate(state.end?.toISOString() || null, true)}</b></div>
        <div className="ax-stat"><span>Storage limit</span><b>{storageLimit ? formatBytes(storageLimit) : 'Not configured'}</b></div>
        <div className="ax-stat"><span>User limit</span><b>{plan?.user_limit ?? 'Not configured'}</b>{userCount !== null && <small>{userCount} role account{userCount === 1 ? '' : 's'} in use</small>}</div>
        <div className="ax-stat"><span>Price</span><b>{plan?.price_inr == null ? (state.isTrial ? 'Free during trial' : 'Not published') : formatInr(plan.price_inr)}</b>{plan?.price_inr != null && <small>{billingLabel(plan.billing_period)}</small>}</div>
      </div>
      {!state.isTrial && tenant.plan_status === 'active' && <p className="ax-plan-line"><CheckCircle2 size={15} /> Active period {formatDate(tenant.subscription_started_at)} to {formatDate(tenant.subscription_ends_at)}. Renewal is confirmed by Acadamix billing.</p>}
      {tenant.plan_status === 'pending_payment' && <p className="ax-plan-line"><CalendarClock size={15} /> Plan selected on {formatDate(tenant.plan_selected_at)}. It activates after Acadamix confirms payment.</p>}
    </section>

    <div className="ax-grid-2">
      <section className="ax-card">
        <h3>{state.isTrial ? 'Current trial features' : 'Available features'}</h3>
        {plan?.features.length ? <ul className="ax-rule-list">{plan.features.map(f => <li key={f}><CheckCircle2 size={14} /> {f}</li>)}</ul>
          : <p className="ax-muted">The feature list for this plan has not been published yet. All modules currently visible in the app are available to this school.</p>}
      </section>
      <section className="ax-card">
        <h3>{state.expired ? 'After expiry' : 'If the plan expires'}</h3>
        <p className="ax-plan-line"><ShieldCheck size={15} /> School data and records are preserved. Nothing is deleted automatically.</p>
        {plan?.restricted_after_expiry.length ? <><p className="ax-muted">These features are restricted until the plan is renewed:</p><ul className="ax-rule-list">{plan.restricted_after_expiry.map(f => <li key={f}>{f}</li>)}</ul></>
          : <p className="ax-muted">Acadamix has not published feature restrictions for expired plans yet.</p>}
      </section>
    </div>

    <section className="ax-card">
      <h3>{state.expired ? 'Upgrade plans' : 'Available plans'}</h3>
      <div className="ax-plan-grid">{catalog.map(p => <div key={p.plan_code} className={'ax-plan-card' + (p.plan_code === tenant.plan_code ? ' current' : '')}>
        <b>{p.display_name}</b><p className="ax-muted">{p.description}</p>
        <span className="ax-plan-price">{p.price_inr == null ? 'Pricing not published yet' : `${formatInr(p.price_inr)} · ${billingLabel(p.billing_period)}`}</span>
        {(p.storage_limit_bytes || p.user_limit) && <small className="ax-muted">{p.storage_limit_bytes ? formatBytes(p.storage_limit_bytes) + ' storage' : ''}{p.storage_limit_bytes && p.user_limit ? ' · ' : ''}{p.user_limit ? p.user_limit + ' users' : ''}</small>}
        {p.plan_code === tenant.plan_code ? <span className="ax-chip">Current plan</span> : <button type="button" className="secondary-action ax-compact" disabled={!!pending} onClick={() => { setChoose(p); setConfirmed(false) }}>Request this plan</button>}
      </div>)}</div>
      {pending && <p className="ax-muted">Plan change request {pending.request_token} for {pending.requested_plan_code} is pending.</p>}
    </section>

    {choose && <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-plan-title">
      <div className="ax-modal">
        <header><h3 id="ax-plan-title">Request {choose.display_name} plan</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={() => setChoose(null)}><X size={16} /></button></header>
        <table className="ax-table"><tbody>
          <tr><th>Current plan</th><td>{plan?.display_name || tenant.plan_code || '—'} ({state.label})</td></tr>
          <tr><th>Requested plan</th><td>{choose.display_name}</td></tr>
          <tr><th>Price</th><td>{formatInr(choose.price_inr)} · {billingLabel(choose.billing_period)}</td></tr>
          <tr><th>Storage limit</th><td>{choose.storage_limit_bytes ? formatBytes(choose.storage_limit_bytes) : 'Not configured'}</td></tr>
        </tbody></table>
        <label className="ax-check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I confirm this plan change request. No payment is taken now; Acadamix confirms billing before the plan changes.</label>
        <footer><button type="button" className="secondary-action" onClick={() => setChoose(null)}>Cancel</button><button type="button" className="primary-action" disabled={!confirmed || busy} onClick={requestPlan}>{busy ? 'Submitting…' : 'Confirm request'}</button></footer>
      </div>
    </div>}
  </div>
}
