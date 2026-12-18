import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FileDown, Send } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { fmtAgo, fmtBytes, fmtDate, fmtInr, fmtNum, title } from '../lib/format'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, Kpi, Loading, Note, PageHeader, Tabs } from '../components/ui'
import { BarList, Chart } from '../components/Chart'

function printInvoice(p: any) {
  const w = window.open('', '_blank', 'width=800,height=900'); if (!w) return
  const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  w.document.write(`<!doctype html><html><head><title>${esc(p.invoice_no)}</title><style>body{font:14px system-ui;margin:48px;color:#111}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:24px}td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left}.r{text-align:right}</style></head><body>
  <h1>RADX · Invoice ${esc(p.invoice_no)}</h1><p>Acadamix platform subscription</p>
  <p><b>Billed to:</b> ${esc(p.school_name ?? p.school_id ?? 'Unlinked payment')} (${esc(p.school_id ?? '')})<br/><b>Date:</b> ${esc(fmtDate(p.created_at, true))}<br/><b>Payment reference:</b> ${esc(p.provider)} ${esc(p.provider_payment_id)}</p>
  <table><tr><th>Description</th><th class="r">Amount</th></tr><tr><td>${esc(title(p.kind))}${p.plan_code ? ` · ${esc(p.plan_code)} plan` : ''}</td><td class="r">${esc(p.currency)} ${Number(p.amount).toFixed(2)}</td></tr>
  ${Number(p.refunded_amount) ? `<tr><td>Refunded</td><td class="r">-${esc(p.currency)} ${Number(p.refunded_amount).toFixed(2)}</td></tr>` : ''}
  <tr><th>Total paid</th><th class="r">${esc(p.currency)} ${(Number(p.amount) - Number(p.refunded_amount)).toFixed(2)}</th></tr></table>
  <p style="margin-top:32px;color:#666">Payment verified by provider webhook on ${esc(fmtDate(p.verified_at, true))}.</p></body></html>`)
  w.document.close(); w.focus(); w.print()
}

export function BillingPage() {
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('billing.overview')
  const [tab, setTab] = useState('subscriptions')
  const [dlg, setDlg] = useState<null | { kind: 'plan'; plan: any } | { kind: 'discount' } | { kind: 'revoke'; discount: any } | { kind: 'review'; req: any; decision: string }>(null)
  const [form, setForm] = useState<Record<string, any>>({})
  const action = (a: string, params: Record<string, unknown>) => async (reason: string) => { await api('billing.action', { p_action: a, p_params: params, p_reason: reason }); reload() }
  return (
    <>
      <PageHeader title="Payments & Billing" description="Plans, subscriptions and verified payments. Revenue counts only provider-verified payments." />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <div className="kpis">
          <Kpi label="Total revenue" value={fmtInr(d.totals.revenue)} hint={d.totals.records ? `${d.totals.records} payment records` : 'No verified payments yet'} />
          <Kpi label="Active subscriptions" value={fmtNum(d.subscriptions.filter((s: any) => s.effective_status === 'active').length)} />
          <Kpi label="Trials" value={fmtNum(d.subscriptions.filter((s: any) => s.effective_status === 'trial').length)} />
          <Kpi label="Expired" value={fmtNum(d.subscriptions.filter((s: any) => s.effective_status === 'expired').length)} tone="warn" />
          <Kpi label="Awaiting payment" value={fmtNum(d.subscriptions.filter((s: any) => s.effective_status === 'pending_payment').length + d.totals.pending)} />
          <Kpi label="Failed transactions" value={fmtNum(d.totals.failed)} tone={d.totals.failed ? 'bad' : undefined} />
          <Kpi label="Refunds" value={fmtInr(d.totals.refunds)} />
          <Kpi label="Payment provider" value={<Badge value={d.provider?.status ?? 'unknown'} label={title(d.provider?.status ?? 'unknown')} />} hint={d.provider?.detail} />
        </div>
        {d.provider?.status !== 'connected' && <Note tone="warn">Razorpay is not connected yet. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET as Edge Function secrets and point the Razorpay webhook to /functions/v1/platform-payments-webhook. Until then no payment is recorded and revenue stays ₹0.</Note>}
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'subscriptions', label: 'Subscriptions' }, { id: 'plans', label: 'Plans' }, { id: 'payments', label: 'Payments' }, { id: 'requests', label: 'Upgrade requests' }, { id: 'discounts', label: 'Discounts' }, { id: 'webhooks', label: 'Webhook log' }]} />
        {tab === 'subscriptions' && <Card><DataTable rows={d.subscriptions} searchKeys={['school_name', 'school_id', 'plan_code']} exportName="subscriptions" columns={[
          { key: 'school_name', label: 'School', render: (r) => <Link to={`/schools/${r.school_id}`}>{r.school_name}</Link> }, { key: 'plan_code', label: 'Plan' },
          { key: 'effective_status', label: 'Status', render: (r) => <Badge value={r.effective_status} /> },
          { key: 'trial_ends_at', label: 'Trial ends', render: (r) => fmtDate(r.trial_ends_at) }, { key: 'subscription_ends_at', label: 'Subscription ends', render: (r) => fmtDate(r.subscription_ends_at) },
          { key: 'price_inr', label: 'Price', render: (r) => (r.price_inr === null ? <span className="muted">not set</span> : `${fmtInr(r.price_inr)} / ${title(r.billing_period)}`) }]} />
          <Note>Change, extend, suspend or reactivate a subscription from the school's page (Subscription tab).</Note></Card>}
        {tab === 'plans' && <div className="grid-2">{d.plans.map((p: any) => <Card key={p.code} title={`${p.name} (${p.code})`} subtitle={p.description} actions={can('billing.manage') && <button className="btn btn-sm" onClick={() => { setForm({ ...p, storage_gb: p.storage_limit_bytes ? p.storage_limit_bytes / 1073741824 : '', features: (p.features ?? []).join('\n') }); setDlg({ kind: 'plan', plan: p }) }}>Edit</button>}>
          <ul className="list"><li><span>Price</span><strong>{p.price_inr === null ? 'Not configured' : `${fmtInr(p.price_inr)} / ${title(p.billing_period)}`}</strong></li><li><span>Trial</span><span>{p.trial_days ? `${p.trial_days} days` : '—'}</span></li>
            <li><span>Storage limit</span><span>{p.storage_limit_bytes ? fmtBytes(p.storage_limit_bytes) : 'Not configured'}</span></li><li><span>User limit</span><span>{p.user_limit ?? 'Not configured'}</span></li><li><span>Schools on plan</span><span>{p.schools} ({p.active} active)</span></li></ul>
          {p.features?.length > 0 && <p className="small muted">{p.features.join(' · ')}</p>}</Card>)}</div>}
        {tab === 'payments' && <Card>{d.payments.length ? <DataTable rows={d.payments} exportName="payments" searchKeys={['school_name', 'invoice_no', 'provider_payment_id']} columns={[
          { key: 'created_at', label: 'Date', render: (r) => fmtDate(r.created_at, true) }, { key: 'school_name', label: 'School', render: (r) => r.school_id ? <Link to={`/schools/${r.school_id}`}>{r.school_name}</Link> : <span className="muted">Unlinked</span> },
          { key: 'amount', label: 'Amount', align: 'right', render: (r) => fmtInr(r.amount) }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'kind', label: 'For', render: (r) => title(r.kind) },
          { key: 'failure_reason', label: 'Failure' }, { key: 'invoice_no', label: 'Invoice', render: (r) => r.invoice_no ? <button className="btn btn-sm" onClick={() => printInvoice(r)}><FileDown size={13} />{r.invoice_no}</button> : '—' }]} />
          : <Empty title="No payments recorded">Payments are created only by the signed payment-provider webhook. None have been received.</Empty>}</Card>}
        {tab === 'requests' && <Card>{d.subscription_requests.length ? <DataTable rows={d.subscription_requests} columns={[{ key: 'token', label: 'Request' }, { key: 'school_id', label: 'School', render: (r) => <Link to={`/schools/${r.school_id}`}>{r.school_id}</Link> }, { key: 'type', label: 'Type', render: (r) => title(r.type) },
          { key: 'plan', label: 'Plan / storage', render: (r) => r.plan ?? fmtBytes(r.extra_bytes) }, { key: 'price', label: 'Quoted', render: (r) => fmtInr(r.price) }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'created_at', label: 'Submitted', render: (r) => fmtDate(r.created_at) }]} />
          : <Empty title="No upgrade requests" />}<Note>Approve or reject these from Requests: approval applies the plan or storage change.</Note></Card>}
        {tab === 'discounts' && <Card actions={can('billing.manage') && <button className="btn btn-sm" onClick={() => { setForm({ school_id: d.subscriptions[0]?.school_id ?? '', kind: 'percent', value: 10, valid_until: '' }); setDlg({ kind: 'discount' }) }}>Add discount</button>}>
          {d.discounts.length ? <DataTable rows={d.discounts} columns={[{ key: 'school_name', label: 'School' }, { key: 'value', label: 'Discount', render: (r) => (r.kind === 'percent' ? `${r.value}%` : fmtInr(r.value)) }, { key: 'reason', label: 'Reason' }, { key: 'valid_until', label: 'Valid until', render: (r) => fmtDate(r.valid_until) }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> },
            { key: 'x', label: '', render: (r) => can('billing.manage') && r.status === 'active' && <button className="btn btn-sm" onClick={() => setDlg({ kind: 'revoke', discount: r })}>Revoke</button> }]} /> : <Empty title="No discounts" />}
          <Note>Discounts are authorised records for invoicing; they are applied when an order is created with the payment provider.</Note></Card>}
        {tab === 'webhooks' && <Card>{d.webhooks.length ? <DataTable rows={d.webhooks} columns={[{ key: 'received_at', label: 'Received', render: (r) => fmtDate(r.received_at, true) }, { key: 'event_type', label: 'Event' }, { key: 'signature_valid', label: 'Signature', render: (r) => <Badge value={r.signature_valid ? 'verified' : 'rejected'} /> }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'error', label: 'Error' }]} /> : <Empty title="No webhooks received" />}</Card>}
      </>}
      {dlg?.kind === 'plan' && <ActionDialog title={`Edit ${dlg.plan.name}`} confirmLabel="Save plan" onClose={() => setDlg(null)}
        onConfirm={action('update_plan', { code: dlg.plan.code, name: form.name, description: form.description, price_inr: form.price_inr === '' || form.price_inr === null ? null : Number(form.price_inr), billing_period: form.billing_period, trial_days: form.trial_days === '' || form.trial_days === null ? null : Number(form.trial_days), storage_limit_bytes: form.storage_gb ? Math.round(Number(form.storage_gb) * 1073741824) : null, user_limit: form.user_limit === '' || form.user_limit === null ? null : Number(form.user_limit), features: String(form.features ?? '').split('\n').map((x) => x.trim()).filter(Boolean) })}
        description="Changes apply to every school on this plan (limits and what schools see in Plan & Subscription).">
        <div className="grid-2 tight">
          <label className="field"><span>Name</span><input value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field"><span>Price (₹)</span><input type="number" min={0} value={form.price_inr ?? ''} onChange={(e) => setForm({ ...form, price_inr: e.target.value })} /></label>
          <label className="field"><span>Billing period</span><select value={form.billing_period ?? 'yearly'} onChange={(e) => setForm({ ...form, billing_period: e.target.value })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="half_yearly">Half-yearly</option><option value="yearly">Yearly</option></select></label>
          <label className="field"><span>Trial days</span><input type="number" min={0} value={form.trial_days ?? ''} onChange={(e) => setForm({ ...form, trial_days: e.target.value })} /></label>
          <label className="field"><span>Storage limit (GB)</span><input type="number" min={0} value={form.storage_gb ?? ''} onChange={(e) => setForm({ ...form, storage_gb: e.target.value })} /></label>
          <label className="field"><span>User limit</span><input type="number" min={0} value={form.user_limit ?? ''} onChange={(e) => setForm({ ...form, user_limit: e.target.value })} /></label>
        </div>
        <label className="field"><span>Description</span><input value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        <label className="field"><span>Features (one per line)</span><textarea rows={4} value={form.features} onChange={(e) => setForm({ ...form, features: e.target.value })} /></label>
      </ActionDialog>}
      {dlg?.kind === 'discount' && d && <ActionDialog title="Authorise a discount" confirmLabel="Create discount" onClose={() => setDlg(null)} onConfirm={action('create_discount', { school_id: form.school_id, kind: form.kind, value: Number(form.value), valid_until: form.valid_until || null })}>
        <div className="grid-2 tight">
          <label className="field"><span>School</span><select value={form.school_id} onChange={(e) => setForm({ ...form, school_id: e.target.value })}>{d.subscriptions.map((s: any) => <option key={s.school_id} value={s.school_id}>{s.school_name}</option>)}</select></label>
          <label className="field"><span>Type</span><select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="percent">Percent</option><option value="amount">Fixed amount (₹)</option></select></label>
          <label className="field"><span>Value</span><input type="number" min={1} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></label>
          <label className="field"><span>Valid until</span><input type="date" value={form.valid_until} onChange={(e) => setForm({ ...form, valid_until: e.target.value })} /></label>
        </div></ActionDialog>}
      {dlg?.kind === 'revoke' && <ActionDialog title="Revoke discount" danger confirmLabel="Revoke" onClose={() => setDlg(null)} onConfirm={action('revoke_discount', { id: dlg.discount.id, school_id: dlg.discount.school_id })} />}
    </>
  )
}

export function EmailsPage() {
  const { can } = useAuth()
  const [page, setPage] = useState(0)
  const { data: d, error, loading, reload } = useApi<any>('emails.overview', { p_page: page })
  const [tpl, setTpl] = useState<any>(null)
  const [sent, setSent] = useState<string | null>(null)
  const t = d?.totals
  return (
    <>
      <PageHeader title="Emails" description="Platform email log (admin alerts, request replies) and Supabase Auth email activity."
        actions={can('settings.manage') && <button className="btn btn-sm" onClick={async () => { const r = await api<{ note: string }>('emails.send_test'); setSent(r.note); reload() }}><Send size={14} />Send test to me</button>} />
      {sent && <Note>{sent}</Note>}
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <div className="kpis">
          <Kpi label="Sent" value={fmtNum(t.sent)} /><Kpi label="Delivered" value={fmtNum(t.delivered)} hint="Needs provider delivery webhooks" />
          <Kpi label="Failed" value={fmtNum(t.failed)} tone={t.failed ? 'bad' : undefined} /><Kpi label="Bounced" value={fmtNum(t.bounced)} />
          <Kpi label="Bounce rate" value={t.sent ? `${((t.bounced / t.sent) * 100).toFixed(1)}%` : '—'} /><Kpi label="Pending" value={fmtNum(t.pending)} />
          <Kpi label="Provider" value={<Badge value={d.provider?.status ?? 'unknown'} label={title(d.provider?.status ?? 'unknown')} />} hint={d.provider?.detail} />
        </div>
        {d.provider?.status !== 'connected' && <Note tone="warn">No email provider is connected. Emails stay queued (and are retried hourly) until RESEND_API_KEY and RADX_EMAIL_FROM are set as Edge Function secrets.</Note>}
        <div className="grid-2">
          <Card title="Delivery trend (60 days)"><Chart data={d.by_day} x="day" series={[{ key: 'sent', label: 'Sent' }, { key: 'failed', label: 'Failed' }]} emptyLabel="No platform emails yet." /></Card>
          <Card title="Supabase Auth emails (30 days)" subtitle="Sent by Supabase Auth; last send time per account">
            <div className="kpis kpis-tight"><Kpi label="Verification" value={fmtNum(d.auth_emails.verification_sent_30d)} hint={`${d.auth_emails.verification_pending} unverified`} /><Kpi label="Password reset" value={fmtNum(d.auth_emails.password_reset_sent_30d)} /><Kpi label="Email change" value={fmtNum(d.auth_emails.email_change_sent_30d)} /></div>
            <ul className="list">{d.auth_emails.recent.slice(0, 6).map((r: any, i: number) => <li key={i}><span>{title(r.kind)} · {r.email}</span><small className="muted">{fmtAgo(r.at)}</small></li>)}</ul></Card>
          <Card title="By school"><BarList items={d.by_school.map((s: any) => ({ label: s.school_id, value: s.total }))} empty="No emails yet." /></Card>
          <Card title="Templates"><DataTable rows={d.templates} columns={[{ key: 'name', label: 'Template' }, { key: 'category', label: 'Category' }, { key: 'subject', label: 'Subject' }, { key: 'is_active', label: 'Active', render: (r) => (r.is_active ? 'Yes' : 'No') },
            { key: 'x', label: '', render: (r) => can('emails.manage') && <button className="btn btn-sm" onClick={() => setTpl({ ...r })}>Edit</button> }]} /></Card>
        </div>
        <Card title="Email log"><DataTable rows={d.logs} pageSize={50} exportName="emails" columns={[{ key: 'created_at', label: 'Queued', render: (r) => fmtDate(r.created_at, true) }, { key: 'category', label: 'Category', render: (r) => title(r.category) }, { key: 'recipient', label: 'To' }, { key: 'subject', label: 'Subject' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'attempts', label: 'Tries', align: 'right' }, { key: 'error', label: 'Error' }]} empty="No platform emails have been queued yet." />
          <div className="pager"><button className="btn btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-sm" disabled={d.logs.length < 50} onClick={() => setPage(page + 1)}>Next</button></div></Card>
        {d.notes.map((n: string) => <Note key={n}>{n}</Note>)}
      </>}
      {tpl && <ActionDialog title={`Template: ${tpl.name}`} confirmLabel="Save template" onClose={() => setTpl(null)} onConfirm={async (reason) => { await api('emails.template_update', { p_code: tpl.code, p_subject: tpl.subject, p_body: tpl.body_text, p_active: tpl.is_active, p_reason: reason }); reload() }}
        description="Placeholders like {{title}} are filled when the email is sent.">
        <label className="field"><span>Subject</span><input value={tpl.subject} onChange={(e) => setTpl({ ...tpl, subject: e.target.value })} /></label>
        <label className="field"><span>Body</span><textarea rows={8} value={tpl.body_text} onChange={(e) => setTpl({ ...tpl, body_text: e.target.value })} /></label>
        <label className="field check"><input type="checkbox" checked={tpl.is_active} onChange={(e) => setTpl({ ...tpl, is_active: e.target.checked })} /><span>Active</span></label>
      </ActionDialog>}
    </>
  )
}

export function ConnectorsPage() {
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('connectors.overview')
  const [dlg, setDlg] = useState<any>(null)
  return (
    <>
      <PageHeader title="Connectors" description="Platform integrations and each school's own connectors. Credentials are never shown." />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <Card title="Platform integrations" subtitle="Status refreshed by the health check (every 10 minutes)">
          <DataTable rows={d.platform} columns={[{ key: 'display_name', label: 'Service' }, { key: 'category', label: 'Category', render: (r) => title(r.category) }, { key: 'scope', label: 'Scope', render: (r) => (r.scope === 'per_school' ? 'Per school' : 'Platform') },
            { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'detail', label: 'Detail' }, { key: 'last_success_at', label: 'Last success', render: (r) => fmtAgo(r.last_success_at) }, { key: 'last_checked_at', label: 'Checked', render: (r) => fmtAgo(r.last_checked_at) },
            { key: 'x', label: '', render: (r) => can('connectors.manage') && r.scope === 'platform' && <button className="btn btn-sm" onClick={() => setDlg(r)}>{r.status === 'disabled' ? 'Enable' : 'Disable'}</button> }]} />
        </Card>
        <div className="grid-2">
          <Card title="SMS (MSG91) by school">{d.sms.length ? <DataTable rows={d.sms} columns={[{ key: 'school_name', label: 'School', render: (r) => <Link to={`/schools/${r.school_id}`}>{r.school_name}</Link> }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status === 'connected' ? 'connected' : r.status} /> }, { key: 'sent_this_month', label: 'Sent (month)', align: 'right' }, { key: 'failed_this_month', label: 'Failed', align: 'right' }, { key: 'last_verified_at', label: 'Last verified', render: (r) => fmtAgo(r.last_verified_at) }, { key: 'last_failure', label: 'Last failure', render: (r) => fmtAgo(r.last_failure) }]} /> : <Empty title="No school has connected SMS" />}</Card>
          <Card title="WhatsApp Business by school">{!d.whatsapp.installed ? <Note>The WhatsApp Business module is built but not installed on the database yet (on hold). Each school will connect its own WhatsApp Business account; credentials stay per school.</Note>
            : d.whatsapp.connections.length ? <DataTable rows={d.whatsapp.connections} columns={[{ key: 'school_id', label: 'School' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'updated_at', label: 'Updated', render: (r) => fmtAgo(r.updated_at) }]} /> : <Empty title="No school has connected WhatsApp" />}</Card>
          <Card title="Bus GPS devices">{d.gps.length ? <DataTable rows={d.gps} columns={[{ key: 'school_name', label: 'School' }, { key: 'label', label: 'Device' }, { key: 'provider', label: 'Provider' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'last_seen_at', label: 'Last seen', render: (r) => fmtAgo(r.last_seen_at) }]} /> : <Empty title="No GPS devices registered" />}</Card>
          <Card title="Acadamix AI by school">{d.ai.length ? <DataTable rows={d.ai} columns={[{ key: 'school_name', label: 'School' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'activated_at', label: 'Activated', render: (r) => fmtDate(r.activated_at) }]} /> : <Empty title="No AI settings yet" />}</Card>
          <Card title="Announcement deliveries by channel"><DataTable rows={d.announcement_channels} columns={[{ key: 'channel', label: 'Channel' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'count', label: 'Count', align: 'right' }]} empty="No deliveries." /></Card>
        </div>
        {d.notes.map((n: string) => <Note key={n}>{n}</Note>)}
      </>}
      {dlg && <ActionDialog title={`${dlg.status === 'disabled' ? 'Enable' : 'Disable'} ${dlg.display_name}`} danger={dlg.status !== 'disabled'} confirmLabel={dlg.status === 'disabled' ? 'Enable' : 'Disable'} onClose={() => setDlg(null)}
        onConfirm={async (reason) => { await api('connectors.action', { p_provider: dlg.provider, p_enabled: dlg.status === 'disabled', p_reason: reason }); reload() }}
        description={dlg.provider === 'resend' ? 'While disabled, platform emails stay queued and are not sent.' : 'The health check skips a disabled integration.'} />}
    </>
  )
}
