import { useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { fmtBytes, fmtDate, fmtInr, fmtNum, fmtAgo, todayIST, title } from '../lib/format'
import { Badge, Card, DateRange, ErrorState, Kpi, Loading, Note, PageHeader } from '../components/ui'
import { Chart } from '../components/Chart'

export default function Overview() {
  const [range, setRange] = useState({ from: todayIST(-29), to: todayIST() })
  const { data: d, error, loading, reload } = useApi<any>('overview', { p_from: range.from, p_to: range.to })
  return (
    <>
      <PageHeader title="Acadamix Overview" description="Live state of Acadamix, the RADX school product, computed from recorded data."
        actions={<><DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} /><button className="icon-btn" onClick={reload} aria-label="Refresh"><RefreshCw size={16} /></button></>} />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <div className="kpis">
          <Kpi label="Registered schools" value={fmtNum(d.schools.total)} hint={`${d.schools.active} active · ${d.schools.suspended} suspended`} />
          <Kpi label="Trial schools" value={fmtNum(d.schools.trial)} hint={`${d.schools.expired} expired`} tone={d.schools.expired ? 'warn' : undefined} />
          <Kpi label="Active subscriptions" value={fmtNum(d.schools.paid_active)} hint={`${d.schools.pending_payment} awaiting payment`} />
          <Kpi label="Total users" value={fmtNum(d.users.total)} hint={`${d.users.school_admins} school admins · ${d.users.platform_admins} RADX admins`} />
          <Kpi label="Students" value={fmtNum(d.people.students)} />
          <Kpi label="Teachers & staff" value={fmtNum(d.people.teachers + d.people.staff)} hint={`${fmtNum(d.people.teachers)} teachers`} />
          <Kpi label="Platform revenue" value={fmtInr(d.revenue.total)} hint={d.revenue.records ? `${fmtInr(d.revenue.in_range)} in range` : 'No verified payments recorded yet'} />
          <Kpi label="MRR" value={d.mrr.value === null ? '—' : fmtInr(d.mrr.value)} hint={d.mrr.active_subscriptions && !d.mrr.priced_subscriptions ? 'Plan prices not configured' : `${d.mrr.priced_subscriptions} priced subscriptions`} />
          <Kpi label="Pending payments" value={fmtNum(d.revenue.pending + d.schools.pending_payment)} hint={`${d.revenue.failed} failed transactions`} tone={d.revenue.failed ? 'warn' : undefined} />
          <Kpi label="Storage used" value={fmtBytes(d.storage.bytes)} hint={`${fmtNum(d.storage.files)} files`} />
          <Kpi label="AI requests" value={fmtNum(d.ai.requests)} hint={`${d.ai.failed} failed · ${fmtNum(d.ai.tokens)} tokens`} tone={d.ai.failed ? 'warn' : undefined} />
          <Kpi label="Control Center API" value={fmtNum(d.api.requests)} hint={`${d.api.errors} errors`} />
          <Kpi label="Emails" value={fmtNum(d.email.sent)} hint={`${d.email.failed} failed · ${d.email.pending} pending`} />
          <Kpi label="Open requests" value={<Link to="/p/acadamix/requests">{fmtNum(d.requests_open)}</Link>} />
          <Kpi label="Open security events" value={<Link to="/security">{fmtNum(d.security_open)}</Link>} tone={d.security_open ? 'bad' : 'good'} />
        </div>
        <div className="grid-2">
          <Card title="School registrations" subtitle="New schools per day"><Chart data={d.series} x="day" series={[{ key: 'schools', label: 'Schools' }]} kind="bar" /></Card>
          <Card title="Student growth" subtitle="Students added per day"><Chart data={d.series} x="day" series={[{ key: 'students', label: 'Students' }]} kind="bar" /></Card>
          <Card title="AI usage" subtitle="AI requests per day"><Chart data={d.series} x="day" series={[{ key: 'ai', label: 'AI requests' }]} /></Card>
          <Card title="System health" actions={<Link className="btn btn-sm" to="/dependencies">Details</Link>}>
            {d.health.length ? <ul className="list">{d.health.slice(0, 10).map((h: any) => <li key={h.component}><span>{h.component}</span><span className="row-gap"><small className="muted">{fmtAgo(h.checked_at)}</small><Badge value={h.status} /></span></li>)}</ul>
              : <Note>No health check has run yet. Checks run every 10 minutes once the platform-admin function is deployed, or run one from Dependencies.</Note>}
          </Card>
        </div>
        <Card title="Recent platform activity">
          {d.recent_events.length ? <ul className="list">{d.recent_events.map((e: any) => <li key={e.id}><span><Badge value="normal" label={title(e.type)} /> {e.payload?.school_name ?? e.payload?.title ?? ''} {e.school_id && <Link to={`/p/acadamix/schools/${e.school_id}`} className="muted small">{e.school_id}</Link>}</span><small className="muted">{fmtDate(e.at, true)}</small></li>)}</ul>
            : <Note>No events recorded yet.</Note>}
        </Card>
      </>}
    </>
  )
}
