import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { download, fmtAgo, fmtBytes, fmtDate, fmtInr, fmtNum, pct, toCsv, todayIST, title } from '../lib/format'
import { ActionDialog, Badge, Card, DataTable, DateRange, ErrorState, Kpi, Loading, Meter, Note, PageHeader } from '../components/ui'
import { BarList, Chart } from '../components/Chart'
import { useAuth } from '../auth/AuthProvider'
import { api, auditedDownload } from '../lib/api'

export function UsersPage() {
  const [kind, setKind] = useState(''); const [search, setSearch] = useState(''); const [page, setPage] = useState(0); const [q, setQ] = useState('')
  const { data, error, loading, reload } = useApi<any>('users.list', { p_search: q || null, p_kind: kind || null, p_page: page })
  return (
    <>
      <PageHeader title="Users" description="Every sign-in account across Acadamix and RADX. Emails are masked." />
      <ErrorState error={error} retry={reload} />
      {data && <div className="kpis"><Kpi label="Accounts" value={fmtNum(data.summary.total)} /><Kpi label="Signed in (7 days)" value={fmtNum(data.summary.signed_in_7d)} /><Kpi label="Signed in (30 days)" value={fmtNum(data.summary.signed_in_30d)} /><Kpi label="Unconfirmed email" value={fmtNum(data.summary.unconfirmed)} /></div>}
      <Card>
        <div className="table-toolbar">
          <form className="search" onSubmit={(e) => { e.preventDefault(); setPage(0); setQ(search) }}><input placeholder="Search email or school ID, press Enter" value={search} onChange={(e) => setSearch(e.target.value)} /></form>
          <select value={kind} onChange={(e) => { setKind(e.target.value); setPage(0) }} aria-label="Account type"><option value="">All account types</option><option value="school_admin">School admins</option><option value="school_role">School role users</option><option value="platform_admin">RADX administrators</option><option value="unlinked">Not linked to a school</option></select>
        </div>
        {loading && !data ? <Loading /> : data && <>
          <DataTable rows={data.rows} pageSize={50} exportName="users" columns={[
            { key: 'email', label: 'Email' }, { key: 'kind', label: 'Type', render: (r) => title(r.kind) },
            { key: 'school_name', label: 'School', render: (r) => r.school_id ? <Link to={`/p/acadamix/schools/${r.school_id}`}>{r.school_name ?? r.school_id}</Link> : '—' },
            { key: 'role', label: 'Role' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.banned ? 'suspended' : r.status} /> },
            { key: 'mfa', label: 'MFA', render: (r) => (r.mfa ? 'Yes' : 'No') }, { key: 'created_at', label: 'Created', render: (r) => fmtDate(r.created_at) },
            { key: 'last_sign_in_at', label: 'Last sign-in', render: (r) => fmtAgo(r.last_sign_in_at), sort: (r) => r.last_sign_in_at ?? '' }]} />
          <div className="pager"><span className="muted small">{data.total} accounts</span><button className="btn btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-sm" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button></div>
        </>}
      </Card>
    </>
  )
}

const METRICS: { key: string; label: string; fmt?: (v: number) => string }[] = [
  { key: 'schools_registered', label: 'School registrations' }, { key: 'students_admitted', label: 'Students added' }, { key: 'users_created', label: 'User accounts created' },
  { key: 'subscriptions_started', label: 'Subscriptions started' }, { key: 'revenue', label: 'Revenue', fmt: fmtInr }, { key: 'ai_requests', label: 'AI requests' },
  { key: 'ai_tokens', label: 'AI tokens' }, { key: 'files_uploaded', label: 'Files uploaded' }, { key: 'storage_added_bytes', label: 'Storage added', fmt: fmtBytes },
  { key: 'api_requests', label: 'Control Center API requests' }, { key: 'school_activity', label: 'School activity (audited actions)' }, { key: 'active_users', label: 'Daily active users' },
]

export function AnalyticsPage() {
  const [range, setRange] = useState({ from: todayIST(-29), to: todayIST() })
  const { data, error, loading, reload } = useApi<any>('analytics', { p_from: range.from, p_to: range.to })
  const cumulative = useMemo(() => {
    if (!data) return []
    let sc = data.cumulative_start.schools, st = data.cumulative_start.students, sb = Number(data.cumulative_start.storage_bytes)
    return data.series.map((d: any) => { sc += Number(d.schools_registered ?? 0); st += Number(d.students_admitted ?? 0); sb += Number(d.storage_added_bytes ?? 0); return { day: d.day, schools: sc, students: st, storage: sb } })
  }, [data])
  const delta = (k: string) => { const a = Number(data?.totals?.[k] ?? 0), b = Number(data?.previous_totals?.[k] ?? 0); return b ? Math.round(((a - b) / b) * 100) : null }
  return (
    <>
      <PageHeader title="Analytics" description="Trends from recorded data, compared with the previous period of the same length."
        actions={<><DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />{data && <button className="btn btn-sm" onClick={() => auditedDownload('radx-analytics', data.series.length, () => download(`radx-analytics-${range.from}-${range.to}.csv`, toCsv(data.series.map((d: any) => Object.fromEntries([['day', d.day], ...METRICS.map((m) => [m.label, d[m.key] ?? 0])]))))).catch(() => {})}><Download size={14} />Report</button>}</>} />
      <ErrorState error={error} retry={reload} />
      {loading && !data ? <Loading /> : data && <>
        <div className="kpis">{METRICS.filter((m) => m.key !== 'active_users').map((m) => <Kpi key={m.key} label={m.label} value={(m.fmt ?? fmtNum)(Number(data.totals[m.key] ?? 0))} delta={delta(m.key)} hint="vs previous period" />)}</div>
        <div className="grid-2">
          <Card title="Cumulative schools"><Chart data={cumulative} x="day" series={[{ key: 'schools', label: 'Schools' }]} /></Card>
          <Card title="Cumulative students"><Chart data={cumulative} x="day" series={[{ key: 'students', label: 'Students' }]} /></Card>
          <Card title="School registrations"><Chart kind="bar" data={data.series} x="day" series={[{ key: 'schools_registered', label: 'Registrations' }]} /></Card>
          <Card title="Subscriptions started"><Chart kind="bar" data={data.series} x="day" series={[{ key: 'subscriptions_started', label: 'Subscriptions' }]} /></Card>
          <Card title="Revenue (verified payments)"><Chart kind="bar" data={data.series} x="day" series={[{ key: 'revenue', label: 'Revenue' }]} format={(v) => fmtInr(v)} emptyLabel="No verified payments in this range." /></Card>
          <Card title="AI usage"><Chart data={data.series} x="day" series={[{ key: 'ai_requests', label: 'Requests' }]} /></Card>
          <Card title="Storage growth"><Chart data={cumulative} x="day" series={[{ key: 'storage', label: 'Total storage' }]} format={fmtBytes} /></Card>
          <Card title="Control Center API usage"><Chart kind="bar" data={data.series} x="day" series={[{ key: 'api_requests', label: 'API requests' }]} /></Card>
          <Card title="School activity"><Chart data={data.series} x="day" series={[{ key: 'school_activity', label: 'Audited school actions' }]} /></Card>
          <Card title="Daily active users" subtitle={data.active_users_tracking_since ? `Tracked since ${fmtDate(data.active_users_tracking_since)}` : 'Tracking starts once the collector runs'}>
            <Chart data={data.series} x="day" series={[{ key: 'active_users', label: 'Active users' }]} emptyLabel="Active-user tracking has no history in this range yet." /></Card>
          <Card title="Schools by state"><BarList items={data.by_state.map((s: any) => ({ label: s.state, value: s.schools }))} /></Card>
          <Card title="Schools by plan"><BarList items={data.by_plan.map((s: any) => ({ label: `${s.plan} · ${title(s.status)}`, value: s.schools }))} /></Card>
        </div>
      </>}
    </>
  )
}

export function UsagePage() {
  const { can } = useAuth()
  const [range, setRange] = useState({ from: todayIST(-29), to: todayIST() })
  const { data, error, loading, reload } = useApi<any>('usage', { p_from: range.from, p_to: range.to })
  const [saving, setSaving] = useState(false); const [thr, setThr] = useState<Record<string, any> | null>(null)
  const daily = useMemo(() => {
    if (!data) return []
    const m: Record<string, any> = {}
    data.daily.forEach((r: any) => { (m[r.day] ??= { day: r.day })[r.metric] = Number(r.value) })
    return Object.values(m).sort((a: any, b: any) => (a.day > b.day ? 1 : -1))
  }, [data])
  const bySchool = (metric: string) => (data?.daily_by_school_totals ?? []).filter((r: any) => r.metric === metric)
  const warn = Number(data?.thresholds?.storage_warn_percent ?? 80)
  return (
    <>
      <PageHeader title="Usage & Limits" description="Daily rollups written by the platform collector every minute, plus live counts against each school's limits."
        actions={<DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />} />
      <ErrorState error={error} retry={reload} />
      {loading && !data ? <Loading /> : data && <>
        {data.tracking_since ? <Note>Usage history starts {fmtDate(data.tracking_since)} (when tracking began). Snapshot metrics such as storage and active users have no earlier history.</Note> : <Note tone="warn">No usage rollups yet. They appear within a minute of the collector job running.</Note>}
        <div className="grid-2">
          <Card title="Platform API requests"><Chart kind="bar" data={daily} x="day" series={[{ key: 'api_requests', label: 'API requests' }]} /></Card>
          <Card title="Active users"><Chart data={daily} x="day" series={[{ key: 'active_users', label: 'Active users' }]} /></Card>
          <Card title="Storage (daily snapshot)"><Chart data={daily} x="day" series={[{ key: 'storage_bytes', label: 'Storage' }]} format={fmtBytes} /></Card>
          <Card title="Database size (daily snapshot)"><Chart data={daily} x="day" series={[{ key: 'db_size_bytes', label: 'Database' }]} format={fmtBytes} /></Card>
          <Card title="AI requests by school (range)"><BarList items={bySchool('ai_requests').map((r: any) => ({ label: r.school_id, value: Number(r.value) }))} empty="No AI requests in this range." /></Card>
          <Card title="SMS / WhatsApp / email by school (range)"><BarList items={['sms_sent', 'whatsapp_sent', 'emails_sent'].flatMap((m) => bySchool(m).map((r: any) => ({ label: `${r.school_id} · ${title(m)}`, value: Number(r.value) })))} empty="No messages sent in this range." /></Card>
        </div>
        <Card title="School usage against limits" actions={<button className="btn btn-sm" onClick={() => download('school-usage.csv', toCsv(data.schools.map((s: any) => ({ school_id: s.school_id, school: s.school_name, plan: s.plan_code, ...s.current, ...Object.fromEntries(Object.entries(s.limits).map(([k, v]) => [`limit_${k}`, v])) }))))}><Download size={14} />CSV</button>}>
          <DataTable rows={data.schools} searchKeys={['school_name', 'school_id']} columns={[
            { key: 'school_name', label: 'School', render: (r) => <Link to={`/p/acadamix/schools/${r.school_id}`}>{r.school_name}</Link> },
            { key: 'plan_code', label: 'Plan' },
            { key: 'storage', label: 'Storage', render: (r) => <div><small>{fmtBytes(r.current.storage_bytes)}{r.limits.storage_limit_bytes ? ` / ${fmtBytes(r.limits.storage_limit_bytes)}` : ''}</small><Meter value={r.current.storage_bytes} max={r.limits.storage_limit_bytes} /></div> },
            { key: 'students', label: 'Students', render: (r) => <span className={r.limits.student_limit && r.current.students >= r.limits.student_limit ? 'text-bad' : ''}>{fmtNum(r.current.students)}{r.limits.student_limit ? ` / ${fmtNum(r.limits.student_limit)}` : ''}</span> },
            { key: 'users', label: 'Logins', render: (r) => `${fmtNum(r.current.users)}${r.limits.user_limit ? ` / ${fmtNum(r.limits.user_limit)}` : ''}` },
            { key: 'ai', label: 'AI today', render: (r) => `${fmtNum(r.current.ai_requests_today)}${r.limits.ai_daily_requests ? ` / ${fmtNum(r.limits.ai_daily_requests)}` : ''}` },
            { key: 'tokens', label: 'AI tokens (month)', render: (r) => `${fmtNum(r.current.ai_tokens_month)}${r.limits.ai_monthly_tokens ? ` / ${fmtNum(r.limits.ai_monthly_tokens)}` : ''}` },
            { key: 'sms', label: 'SMS (month)', render: (r) => `${fmtNum(r.current.sms_month)}${r.limits.sms_monthly ? ` / ${fmtNum(r.limits.sms_monthly)}` : ''}` },
            { key: 'warn', label: 'Warnings', render: (r) => { const w = [] as string[]; if (r.limits.storage_limit_bytes && pct(r.current.storage_bytes, r.limits.storage_limit_bytes) >= warn) w.push('storage'); if (r.limits.ai_daily_requests && r.current.ai_requests_today >= r.limits.ai_daily_requests) w.push('AI'); if (r.limits.student_limit && r.current.students >= r.limits.student_limit) w.push('students'); return w.length ? <Badge value="warn" label={w.join(', ')} /> : <Badge value="ok" label="within limits" /> } },
          ]} />
          <Note>Set per-school quotas from the school's page (Limits). Plan defaults come from Payments & Billing.</Note>
        </Card>
        <Card title="Alert thresholds" actions={can('usage.manage') && can('settings.manage') && (thr ? <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => setSaving(true)}>Save</button>
          : <button className="btn btn-sm" onClick={() => setThr({ ...data.thresholds })}>Edit</button>)}>
          <div className="grid-3">{Object.entries(thr ?? data.thresholds).map(([k, v]) => <label key={k} className="field"><span>{title(k)}</span>{thr ? <input type="number" value={String(v)} onChange={(e) => setThr({ ...thr, [k]: e.target.value })} /> : <strong>{String(v)}</strong>}</label>)}</div>
        </Card>
        {saving && thr && <ActionDialog title="Save alert thresholds" confirmLabel="Save" onClose={() => setSaving(false)}
          onConfirm={async (reason) => { await api('settings.update', { p_params: { thresholds: Object.fromEntries(Object.entries(thr).map(([k, v]) => [k, Number(v)])) }, p_reason: reason }); setThr(null); reload() }} />}
      </>}
    </>
  )
}
