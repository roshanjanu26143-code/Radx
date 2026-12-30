import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { useApi } from '../lib/useApi'
import { fmtBytes, fmtDate, fmtInr, fmtNum, fmtAgo, todayIST, sentence } from '../lib/format'
import { Badge, Card, DateRange, ErrorState, Note, PageHeader, PageLoading, Seg } from '../components/ui'
import { useProducts } from '../lib/products'
import { InstallsCard } from './Products'
import { Chart } from '../components/Chart'

const TRENDS = { students: ['Students added', 'bar'], schools: ['Schools registered', 'bar'], ai: ['AI requests', 'line'] } as const
type Trend = keyof typeof TRENDS

/** One subject with its main number and the details under it. */
function Group({ name, value, hint, rows }: { name: string; value: ReactNode; hint: string; rows: [string, ReactNode, ('bad' | 'warn' | false)?][] }) {
  return <section><h2>{name}</h2><strong className="big">{value}</strong><p>{hint}</p><dl className="sums">{rows.map(([k, v, tone]) => <div key={k}><dt>{k}</dt><dd className={tone || undefined}>{v}</dd></div>)}</dl></section>
}

export default function Overview() {
  const { can } = useAuth()
  const product = useProducts().products?.find((p) => p.slug === 'acadamix')
  const [range, setRange] = useState({ from: todayIST(-29), to: todayIST() })
  const [trend, setTrend] = useState<Trend>('students')
  const { data: d, error, loading, reload } = useApi<any>('overview', { p_from: range.from, p_to: range.to })
  const link = (perm: string, to: string, v: ReactNode) => can(perm) ? <Link to={to}>{v}</Link> : v
  return (
    <>
      <PageHeader title="Acadamix" description="The school product today. Money received, AI, email and trends follow the period you choose."
        actions={<><DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} /><button className="icon-btn" onClick={reload} aria-label="Refresh"><RefreshCw size={17} className={loading ? 'spin' : ''} /></button></>} />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <PageLoading /> : d && <>
        <div className="groups">
          <Group name="Schools" value={fmtNum(d.schools.total)} hint={`registered, ${fmtNum(d.schools.active)} active`} rows={[
            ['On a paid plan', fmtNum(d.schools.paid_active)], ['On trial', fmtNum(d.schools.trial)],
            ['Waiting for payment', fmtNum(d.schools.pending_payment), d.schools.pending_payment > 0 && 'warn'], ['Plan expired', fmtNum(d.schools.expired), d.schools.expired > 0 && 'warn'], ['Suspended', fmtNum(d.schools.suspended)]]} />
          <Group name="People" value={fmtNum(d.people.students)} hint="students in school records" rows={[
            ['Teachers', fmtNum(d.people.teachers)], ['Other staff', fmtNum(d.people.staff)], ['Login accounts', fmtNum(d.users.total)], ['School admins', fmtNum(d.users.school_admins)], ['RADX admins', fmtNum(d.users.platform_admins)]]} />
          <Group name="Money" value={fmtInr(d.revenue.in_range)} hint={d.revenue.records ? 'received in this period' : 'No verified payment recorded yet'} rows={[
            ['All time', fmtInr(d.revenue.total)], ['Each month from plans', d.mrr.value === null ? (d.mrr.active_subscriptions && !d.mrr.priced_subscriptions ? 'Prices not set' : '—') : fmtInr(d.mrr.value)],
            ['Payments in progress', fmtNum(d.revenue.pending)], ['Failed payments', link('billing.read', '/p/acadamix/billing', fmtNum(d.revenue.failed)), d.revenue.failed > 0 && 'bad']]} />
          <Group name="Services" value={fmtNum(d.ai.requests)} hint={`AI requests, ${fmtNum(d.ai.tokens)} tokens`} rows={[
            ['Failed AI requests', fmtNum(d.ai.failed), d.ai.failed > 0 && 'warn'], ['Storage used', `${fmtBytes(d.storage.bytes)} in ${fmtNum(d.storage.files)} files`],
            ['Emails sent', `${fmtNum(d.email.sent)}${d.email.failed ? `, ${fmtNum(d.email.failed)} failed` : ''}`], ['Control Center calls', `${fmtNum(d.api.requests)}${d.api.errors ? `, ${fmtNum(d.api.errors)} errors` : ''}`]]} />
        </div>
        {product && <InstallsCard p={product} />}
        <div className="grid-2-1">
          <Card title={TRENDS[trend][0]} subtitle="Each day of the period" actions={<Seg label="Show" value={trend} onChange={setTrend} options={[['students', 'Students'], ['schools', 'Schools'], ['ai', 'AI']]} />}>
            <Chart key={trend} data={d.series} x="day" series={[{ key: trend, label: TRENDS[trend][0] }]} kind={TRENDS[trend][1]} height={290} />
          </Card>
          <Card title="Open work">
            <dl className="sums">
              <div><dt>Requests from schools</dt><dd>{link('requests.read', '/p/acadamix/requests', fmtNum(d.requests_open))}</dd></div>
              <div><dt>Security events</dt><dd className={d.security_open ? 'bad' : undefined}>{link('security.read', '/security', fmtNum(d.security_open))}</dd></div>
            </dl>
            <h4>System health</h4>
            {d.health.length ? <ul className="list">{[...d.health].sort((a: any, b: any) => Number(a.status === 'ok') - Number(b.status === 'ok')).slice(0, 6).map((h: any) => <li key={h.component}><span>{h.component.replace('Edge function: ', '')}</span><Badge value={h.status} /></li>)}</ul>
              : <Note>No health check has run yet. Checks run every 10 minutes, or start one from System health.</Note>}
            {can('health.read') && d.health.length > 6 && <Link className="btn btn-sm btn-block mt" to="/dependencies">All {fmtNum(d.health.length)} checks</Link>}
          </Card>
        </div>
        <Card title="Latest activity">
          {d.recent_events.length ? <ul className="list">{d.recent_events.map((e: any) => <li key={e.id}><span><strong style={{ fontWeight: 600 }}>{sentence(e.type)}</strong> <span className="muted">{e.payload?.school_name ?? e.payload?.title ?? ''}</span> {e.school_id && link('schools.read', `/p/acadamix/schools/${e.school_id}`, <small>{e.school_id}</small>)}</span><small className="muted" title={fmtDate(e.at, true)}>{fmtAgo(e.at)}</small></li>)}</ul>
            : <Note>No events recorded yet.</Note>}
        </Card>
      </>}
    </>
  )
}
