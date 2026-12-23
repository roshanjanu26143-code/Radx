import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, CalendarPlus, CreditCard, PlayCircle, SlidersHorizontal } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { fmtAgo, fmtBytes, fmtDate, fmtInr, fmtNum, fmtUsd, title } from '../lib/format'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, KV, Kpi, Loading, Meter, Note, PageHeader, Tabs } from '../components/ui'
import { BarList } from '../components/Chart'

export function SchoolsPage() {
  const { data, error, loading, reload } = useApi<any[]>('schools.list')
  const navigate = useNavigate()
  const [status, setStatus] = useState('')
  const rows = (data ?? []).filter((s) => !status || (status === 'suspended' ? s.account_status === 'suspended' : s.plan_status === status))
  return (
    <>
      <PageHeader title="Schools & Tenants" description="Every school registered in Acadamix, read directly from the school records (no copies)." />
      <ErrorState error={error} retry={reload} />
      {loading && !data ? <Loading /> : data && (
        <Card>
          <DataTable rows={rows} exportName="schools" searchKeys={['school_name', 'school_id', 'city', 'state', 'contact_email']} onRow={(r) => navigate(`/p/acadamix/schools/${r.school_id}`)}
            toolbar={<select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter status"><option value="">All statuses</option><option value="trial">Trial</option><option value="active">Active subscription</option><option value="pending_payment">Awaiting payment</option><option value="expired">Expired</option><option value="suspended">Suspended</option></select>}
            columns={[
              { key: 'school_name', label: 'School', render: (r) => <div className="cell-school">{r.logo_url ? <img src={r.logo_url} alt="" /> : <span className="logo-ph">{r.school_name.slice(0, 1)}</span>}<div><strong>{r.school_name}</strong><small className="muted">{r.school_id}</small></div></div> },
              { key: 'registered_at', label: 'Registered', render: (r) => fmtDate(r.registered_at), sort: (r) => r.registered_at },
              { key: 'city', label: 'Location', render: (r) => [r.city, r.state].filter(Boolean).join(', ') || '—' },
              { key: 'contact_email', label: 'Contact' },
              { key: 'plan_code', label: 'Plan', render: (r) => <span>{r.plan_code ?? '—'} <Badge value={r.plan_status} /></span> },
              { key: 'expiry', label: 'Expiry', render: (r) => fmtDate(r.plan_status === 'trial' ? r.trial_ends_at : r.subscription_ends_at), sort: (r) => (r.plan_status === 'trial' ? r.trial_ends_at : r.subscription_ends_at) ?? '' },
              { key: 'students', label: 'Students', align: 'right', render: (r) => fmtNum(r.students) },
              { key: 'staff', label: 'Staff', align: 'right', render: (r) => fmtNum(r.staff) },
              { key: 'storage_bytes', label: 'Storage', align: 'right', render: (r) => fmtBytes(r.storage_bytes) },
              { key: 'account_status', label: 'Account', render: (r) => <Badge value={r.account_status} /> },
              { key: 'last_activity', label: 'Last activity', render: (r) => fmtAgo(r.last_activity), sort: (r) => r.last_activity ?? '' },
            ]} />
        </Card>
      )}
    </>
  )
}

type Dialog = null | 'suspend' | 'reactivate' | 'extend_trial' | 'change_plan' | 'extend_subscription' | 'set_limits' | 'set_subscription_status'

export function SchoolDetailPage() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('schools.detail', { p_school_id: id })
  const [tab, setTab] = useState('overview')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [form, setForm] = useState<Record<string, any>>({})
  const act = (action: string, params: Record<string, unknown> = {}) => async (reason: string) => { await api('schools.action', { p_school_id: id, p_action: action, p_params: params, p_reason: reason }); reload() }

  if (loading && !d) return <Loading />
  if (error) return <><Link to="/p/acadamix/schools" className="back"><ArrowLeft size={14} />Schools</Link><ErrorState error={error} retry={reload} /></>
  if (!d) return null
  const s = d.school, sub = d.subscription
  return (
    <>
      <Link to="/p/acadamix/schools" className="back"><ArrowLeft size={14} />Schools</Link>
      <PageHeader title={s.school_name} description={`${s.school_id} · registered ${fmtDate(s.registered_at)}`}
        actions={<div className="row-gap wrap">
          <Badge value={s.account_status} /><Badge value={sub.plan_status} label={`${sub.plan_code ?? 'No plan'} · ${title(sub.plan_status)}`} />
          {can('schools.manage') && (s.account_status === 'suspended'
            ? <button className="btn" onClick={() => setDialog('reactivate')}><PlayCircle size={15} />Reactivate</button>
            : <button className="btn btn-danger-outline" onClick={() => setDialog('suspend')}><Ban size={15} />Suspend</button>)}
          {can('schools.manage') && ['trial', 'expired', 'setup_pending'].includes(sub.plan_status) && <button className="btn" onClick={() => { setForm({ days: 14 }); setDialog('extend_trial') }}><CalendarPlus size={15} />Extend trial</button>}
          {can('billing.manage') && <button className="btn" onClick={() => { setForm({ plan_code: sub.plan_code ?? 'BASIC', plan_status: 'active', ends_at: '' }); setDialog('change_plan') }}><CreditCard size={15} />Change subscription</button>}
          {can('usage.manage') && <button className="btn" onClick={() => { setForm({ ...d.limits, storage_limit_gb: d.limits.storage_limit_source === 'school override' && d.limits.storage_limit_bytes ? d.limits.storage_limit_bytes / 1073741824 : '' }); setDialog('set_limits') }}><SlidersHorizontal size={15} />Limits</button>}
        </div>} />
      {s.account_status === 'suspended' && <Note tone="warn">Suspended {fmtDate(s.suspended_at, true)}: {s.suspended_reason}. School users cannot read or change this school's data until it is reactivated.</Note>}
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'overview', label: 'Overview' }, { id: 'users', label: 'Users' }, { id: 'students', label: 'Students' }, { id: 'subscription', label: 'Subscription' },
        { id: 'payments', label: 'Payments' }, { id: 'storage', label: 'Storage' }, { id: 'ai', label: 'AI Usage' }, { id: 'activity', label: 'Activity Logs' },
        { id: 'requests', label: 'Requests' }, { id: 'security', label: 'Security' },
      ]} />
      {tab === 'overview' && <div className="grid-2">
        <Card title="School profile"><KV items={[['School ID', s.school_id], ['Short name', s.short_name], ['Registration no.', s.registration_number], ['Address', [s.address_line_1, s.address_line_2, s.city, s.state, s.pincode].filter(Boolean).join(', ')],
          ['Contact email', s.contact_email], ['Started', s.started_year], ['Declared strength', `${fmtNum(s.declared.students)} students · ${fmtNum(s.declared.teachers)} teachers · ${fmtNum(s.declared.staff)} staff · ${fmtNum(s.declared.buses)} buses`]]} /></Card>
        <Card title="At a glance"><div className="kpis kpis-tight">
          <Kpi label="Students" value={fmtNum(d.counts.students)} /><Kpi label="Teachers" value={fmtNum(d.counts.teachers)} /><Kpi label="Staff" value={fmtNum(d.counts.staff)} />
          <Kpi label="Login accounts" value={fmtNum(d.users.role_users + (d.users.admin_present ? 1 : 0))} /><Kpi label="Storage" value={fmtBytes(d.storage.used_bytes)} /><Kpi label="AI requests (30d)" value={fmtNum(d.ai.last_30_days.requests)} />
        </div></Card>
        <Card title="Students by standard"><BarList items={d.students_by_standard.map((x: any) => ({ label: x.standard, value: x.count }))} empty="No students recorded." /></Card>
        <Card title="Platform audit for this school">{d.platform_audit.length ? <ul className="list">{d.platform_audit.slice(0, 8).map((a: any, i: number) => <li key={i}><span><strong>{title(a.action)}</strong> <small className="muted">{a.admin} · {a.reason}</small></span><small className="muted">{fmtDate(a.at, true)}</small></li>)}</ul> : <Empty title="No platform actions yet" />}</Card>
      </div>}
      {tab === 'users' && <PeopleTab schoolId={id} kind="users" summary={d.users} />}
      {tab === 'students' && <PeopleTab schoolId={id} kind="students" summary={d.counts} />}
      {tab === 'subscription' && <div className="grid-2">
        <Card title="Subscription"><KV items={[['Plan', `${sub.plan_name ?? sub.plan_code ?? '—'}`], ['Status', <Badge value={sub.plan_status} />], ['Selected', fmtDate(sub.plan_selected_at)], ['Trial', `${fmtDate(sub.trial_started_at)} → ${fmtDate(sub.trial_ends_at)}`],
          ['Subscription', `${fmtDate(sub.subscription_started_at)} → ${fmtDate(sub.subscription_ends_at)}`], ['Extra storage', fmtBytes(sub.storage_extra_bytes)]]} />
          {can('billing.manage') && <div className="row-gap mt"><button className="btn btn-sm" onClick={() => { setForm({ months: 1, days: 0 }); setDialog('extend_subscription') }}>Extend subscription</button>
            <button className="btn btn-sm" onClick={() => { setForm({ plan_status: sub.plan_status === 'active' ? 'expired' : 'active' }); setDialog('set_subscription_status') }}>{sub.plan_status === 'active' ? 'Suspend subscription' : 'Reactivate subscription'}</button></div>}
        </Card>
        <Card title="Discounts">{sub.discounts.length ? <ul className="list">{sub.discounts.map((x: any) => <li key={x.id}><span>{x.kind === 'percent' ? `${x.value}%` : fmtInr(x.value)} · {x.reason}</span><Badge value={x.status} /></li>)}</ul> : <Empty title="No discounts">Discounts are added from Payments & Billing.</Empty>}</Card>
      </div>}
      {tab === 'payments' && <Card title="Payments">{d.payments.length ? <DataTable rows={d.payments} columns={[{ key: 'created_at', label: 'Date', render: (r) => fmtDate(r.created_at, true) }, { key: 'amount', label: 'Amount', align: 'right', render: (r) => fmtInr(r.amount) }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'invoice_no', label: 'Invoice' }, { key: 'provider_payment_id', label: 'Provider ref' }]} />
        : <Empty title="No verified payments">Payments appear here only after the payment provider's signed webhook confirms them.</Empty>}</Card>}
      {tab === 'storage' && <Card title="Storage"><KV items={[['Used', fmtBytes(d.storage.used_bytes)], ['Limit', d.limits.storage_limit_bytes ? `${fmtBytes(d.limits.storage_limit_bytes)} (${d.limits.storage_limit_source})` : 'Not configured']]} />
        <Meter value={d.storage.used_bytes} max={d.limits.storage_limit_bytes} /><BarList items={d.storage.by_bucket.map((b: any) => ({ label: b.bucket, value: b.bytes, hint: `${b.files} files` }))} format={fmtBytes} empty="No files stored." /></Card>}
      {tab === 'ai' && <Card title="AI usage (last 30 days)">
        <div className="kpis kpis-tight"><Kpi label="Requests" value={fmtNum(d.ai.last_30_days.requests)} /><Kpi label="Failed" value={fmtNum(d.ai.last_30_days.failed)} /><Kpi label="Tokens" value={fmtNum(d.ai.last_30_days.tokens)} /><Kpi label="Estimated cost" value={fmtUsd(d.ai.last_30_days.cost_usd)} /></div>
        {d.ai.settings ? <KV items={[['AI status', <Badge value={d.ai.settings.status} />], ['Daily request limit', fmtNum(d.ai.settings.daily_request_limit)], ['Monthly token limit', fmtNum(d.ai.settings.monthly_token_limit)]]} /> : <Note>AI has not been set up for this school.</Note>}
      </Card>}
      {tab === 'activity' && <div className="grid-2">
        <Card title="School activity (school audit log)">{d.activity.length ? <ul className="list">{d.activity.map((a: any, i: number) => <li key={i}><span>{title(a.action)} <small className="muted">{a.module}</small></span><small className="muted">{fmtDate(a.at, true)}</small></li>)}</ul> : <Empty title="No activity recorded" />}</Card>
        <Card title="Platform events">{d.events.length ? <ul className="list">{d.events.map((e: any, i: number) => <li key={i}><span>{title(e.type)}</span><small className="muted">{fmtDate(e.at, true)}</small></li>)}</ul> : <Empty title="No events" />}</Card>
      </div>}
      {tab === 'requests' && <Card title="Requests">{d.requests.length ? <DataTable rows={d.requests} onRow={(r) => (window.location.href = `/p/acadamix/requests/${r.id}`)} columns={[{ key: 'request_no', label: 'Request' }, { key: 'title', label: 'Title' }, { key: 'category', label: 'Category', render: (r) => title(r.category) }, { key: 'priority', label: 'Priority', render: (r) => <Badge value={r.priority} /> }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'created_at', label: 'Submitted', render: (r) => fmtDate(r.created_at) }]} /> : <Empty title="No requests from this school" />}</Card>}
      {tab === 'security' && <div className="grid-2">
        <Card title="Account security"><KV items={[['Admin last sign-in', fmtDate(d.security.admin_last_sign_in, true)], ['Accounts with temporary password', fmtNum(d.security.role_accounts_pending_password)], ['Inactive role accounts', fmtNum(d.security.role_accounts_inactive)]]} /></Card>
        <Card title="Security events">{d.security.events.length ? <ul className="list">{d.security.events.map((e: any) => <li key={e.id}><span>{e.title}</span><span className="row-gap"><Badge value={e.severity} /><Badge value={e.status} /></span></li>)}</ul> : <Empty title="No security events for this school" />}</Card>
      </div>}

      {dialog === 'suspend' && <ActionDialog title={`Suspend ${s.school_name}?`} danger confirmLabel="Suspend school" confirmText={s.school_id} onClose={() => setDialog(null)} onConfirm={act('suspend')}
        description="All school users immediately lose access to this school's data (enforced by the database). Nothing is deleted. You can reactivate at any time." />}
      {dialog === 'reactivate' && <ActionDialog title={`Reactivate ${s.school_name}?`} confirmLabel="Reactivate" onClose={() => setDialog(null)} onConfirm={act('reactivate')} description="School users regain access immediately." />}
      {dialog === 'extend_trial' && <ActionDialog title="Extend trial" confirmLabel="Extend" onClose={() => setDialog(null)} onConfirm={act('extend_trial', { days: Number(form.days) })}
        description={`Current trial end: ${fmtDate(sub.trial_ends_at)}`}><label className="field"><span>Days to add (1-90)</span><input type="number" min={1} max={90} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label></ActionDialog>}
      {dialog === 'change_plan' && <ActionDialog title="Change subscription" confirmLabel="Save subscription" onClose={() => setDialog(null)}
        onConfirm={act('change_plan', { plan_code: form.plan_code, plan_status: form.plan_status, ends_at: form.ends_at ? new Date(form.ends_at).toISOString() : null })}
        description="Use this after payment is confirmed or for a custom agreement. Payment records are never created here.">
        <div className="grid-2 tight"><label className="field"><span>Plan</span><select value={form.plan_code} onChange={(e) => setForm({ ...form, plan_code: e.target.value })}>{d.plans.map((p: any) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></label>
          <label className="field"><span>Status</span><select value={form.plan_status} onChange={(e) => setForm({ ...form, plan_status: e.target.value })}><option value="active">Active</option><option value="pending_payment">Awaiting payment</option><option value="trial">Trial</option><option value="expired">Expired</option></select></label></div>
        {form.plan_status === 'active' && <label className="field"><span>Subscription ends</span><input type="date" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} /></label>}
      </ActionDialog>}
      {dialog === 'extend_subscription' && <ActionDialog title="Extend subscription" confirmLabel="Extend" onClose={() => setDialog(null)} onConfirm={act('extend_subscription', { months: Number(form.months), days: Number(form.days) })}
        description={`Current end: ${fmtDate(sub.subscription_ends_at)}`}><div className="grid-2 tight"><label className="field"><span>Months</span><input type="number" min={0} max={36} value={form.months} onChange={(e) => setForm({ ...form, months: e.target.value })} /></label>
          <label className="field"><span>Days</span><input type="number" min={0} max={365} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label></div></ActionDialog>}
      {dialog === 'set_subscription_status' && <ActionDialog title={form.plan_status === 'expired' ? 'Suspend subscription' : 'Reactivate subscription'} danger={form.plan_status === 'expired'} confirmLabel="Confirm"
        onClose={() => setDialog(null)} onConfirm={act('set_subscription_status', { plan_status: form.plan_status })}
        description={form.plan_status === 'expired' ? 'Marks the subscription as expired. Acadamix shows the school its expiry state. To block all access use Suspend school instead.' : 'Marks the subscription active again.'} />}
      {dialog === 'set_limits' && <ActionDialog title="Per-school limits" confirmLabel="Save limits" onClose={() => setDialog(null)}
        onConfirm={act('set_limits', { storage_limit_bytes: form.storage_limit_gb ? Math.round(Number(form.storage_limit_gb) * 1073741824) : null, user_limit: num(form.user_limit), student_limit: num(form.student_limit),
          ai_daily_requests: num(form.ai_daily_requests), ai_monthly_tokens: num(form.ai_monthly_tokens), sms_monthly: num(form.sms_monthly), whatsapp_monthly: num(form.whatsapp_monthly), email_monthly: num(form.email_monthly), notes: form.notes ?? null })}
        description="Leave a field empty to use the plan default. AI limits are applied to the Acadamix AI service immediately.">
        <div className="grid-2 tight">
          {[['storage_limit_gb', 'Storage limit (GB)'], ['user_limit', 'Login accounts'], ['student_limit', 'Students'], ['ai_daily_requests', 'AI requests / day'], ['ai_monthly_tokens', 'AI tokens / month'], ['sms_monthly', 'SMS / month'], ['whatsapp_monthly', 'WhatsApp / month'], ['email_monthly', 'Emails / month']].map(([k, l]) =>
            <label key={k} className="field"><span>{l}</span><input type="number" min={0} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>)}
        </div>
        <label className="field"><span>Notes</span><input value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
      </ActionDialog>}
    </>
  )
}
const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v))

function PeopleTab({ schoolId, kind, summary }: { schoolId: string; kind: 'users' | 'students'; summary: any }) {
  const { can } = useAuth()
  const [data, setData] = useState<any>(null)
  const [ask, setAsk] = useState(false)
  if (!can('schools.data')) return <Card><Note>Your role can see counts only. Opening a school's {kind} list needs the "schools.data" permission.</Note>
    <KV items={kind === 'users' ? [['Role accounts', fmtNum(summary.role_users)], ['Admin account', summary.admin_present ? 'Yes' : 'No']] : [['Students', fmtNum(summary.students)]]} /></Card>
  return (
    <Card title={kind === 'users' ? 'School users' : 'Students'} actions={!data && <button className="btn btn-primary btn-sm" onClick={() => setAsk(true)}>Open list</button>}>
      {!data && <Note>Personal data opens only with a recorded reason. Emails are masked.</Note>}
      {data && kind === 'users' && <>
        {data.admin && <KV items={[['School admin', data.admin.email], ['Created', fmtDate(data.admin.created_at)], ['Last sign-in', fmtDate(data.admin.last_sign_in_at, true)]]} />}
        <DataTable rows={data.role_users} searchKeys={['email', 'role', 'person_id']} columns={[{ key: 'email', label: 'Email' }, { key: 'role', label: 'Role' }, { key: 'person_id', label: 'Person ID' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'pages', label: 'Pages', align: 'right' }, { key: 'last_sign_in_at', label: 'Last sign-in', render: (r) => fmtAgo(r.last_sign_in_at) }]} />
      </>}
      {data && kind === 'students' && <DataTable rows={data} searchKeys={['name', 'person_id', 'standard', 'section']} columns={[{ key: 'person_id', label: 'Admission no.' }, { key: 'name', label: 'Name' }, { key: 'standard', label: 'Standard' }, { key: 'section', label: 'Section' }, { key: 'admitted_at', label: 'Added', render: (r) => fmtDate(r.admitted_at) }]} />}
      {ask && <ActionDialog title={`Open ${kind} list`} confirmLabel="Open" onClose={() => setAsk(false)} description="This access is recorded in the platform audit trail with your reason."
        onConfirm={async (reason) => setData(await api('schools.people', { p_school_id: schoolId, p_kind: kind, p_reason: reason }))} />}
    </Card>
  )
}
