import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, HardDrive, IndianRupee, RefreshCw } from 'lucide-react'
import { fmtAgo, fmtBytes, fmtDate, fmtNum, todayIST } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { BarList, Chart } from '../../components/Chart'
import { Card, Empty, ErrorState, Kpi, PageHeader, PageLoading } from '../../components/ui'
import { money } from '../subscriptions/shared'
import { gb, monthName, USAGE, UsageBar, type SchoolRow } from './shared'

type Activity = { at: string; kind: 'invoice' | 'payment' | 'request'; school_id: string; school_name: string; text: string; amount_paise?: number; bytes?: number; status?: string }
type Data = {
  schools: SchoolRow[]; totals: { registered: number; active: number; used_bytes: number; allocated_bytes: number; images_count: number; files_count: number }; platform_files_bytes: number
  database: { size_bytes: number; transactions: number; transactions_since: string | null }; activity: { uploaded_images: number; uploaded_files: number; uploaded_bytes: number; deleted_items: number; deleted_bytes: number }
  trend: { day: string; used_bytes: number }[]; last_sync_at: string | null; money?: { pending_count: number; pending_paise: number; overdue_count: number; overdue_paise: number }; collected_paise?: number; estimated_month_paise?: number
  revenue?: { month: string; billed_paise: number; collected_paise: number; cost_paise: number | null }[]; billing_activity?: Activity[]
}
const monthStart = (offset = 0) => { const [y, m] = todayIST().split('-').map(Number); return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10) }
const dayBefore = (d: string) => new Date(new Date(`${d}T00:00:00Z`).getTime() - 86400e3).toISOString().slice(0, 10)
const RANGES: [string, () => [string, string]][] = [['Today', () => [todayIST(), todayIST()]], ['7 days', () => [todayIST(-6), todayIST()]], ['30 days', () => [todayIST(-29), todayIST()]], ['This month', () => [monthStart(), todayIST()]], ['Last month', () => [monthStart(-1), dayBefore(monthStart())]]]
const ICON = { invoice: FileText, payment: IndianRupee, request: HardDrive }

export function UsageOverview() {
  const [name, setName] = useState('30 days'), [range, setRange] = useState<[string, string]>(RANGES[2][1]())
  const { data: d, error, loading, reload } = useApi<Data>('usage.overview', { p_from: range[0], p_to: range[1] })
  const near = d?.schools.filter((s) => s.alert_step > 0).sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0)) ?? []
  const top = d ? [...d.schools].sort((a, b) => b.used_bytes - a.used_bytes) : []
  const waiting = d?.schools.filter((s) => s.pending_request_bytes).length ?? 0
  return <>
    <PageHeader title="Usage and storage" description={d?.last_sync_at ? `Measured from stored files every 5 minutes. Last measured ${fmtAgo(d.last_sync_at)}.` : 'Measured from stored files every 5 minutes.'} actions={<button className="icon-btn" onClick={reload} aria-label="Refresh"><RefreshCw size={16} /></button>} />
    <div className="filters" role="group" aria-label="Date range"><div className="seg">{RANGES.map(([label, get]) => <button key={label} aria-pressed={name === label} onClick={() => { setName(label); setRange(get()) }}>{label}</button>)}<button aria-pressed={name === 'Custom'} onClick={() => setName('Custom')}>Custom range</button></div>
      {name === 'Custom' && <span className="row-gap"><input type="date" aria-label="From" value={range[0]} max={range[1]} onChange={(e) => e.target.value && setRange([e.target.value, range[1]])} /><span className="muted">to</span><input type="date" aria-label="To" value={range[1]} min={range[0]} max={todayIST()} onChange={(e) => e.target.value && setRange([range[0], e.target.value])} /></span>}</div>
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && <>
      <div className="kpis kpis-5">
        <Kpi label="Registered schools" value={fmtNum(d.totals.registered)} hint={`${fmtNum(d.totals.active)} active`} />
        <Kpi label="Storage used" value={gb(d.totals.used_bytes)} hint={`${fmtNum(d.totals.images_count)} images, ${fmtNum(d.totals.files_count)} files`} />
        <Kpi label="Storage allocated" value={gb(d.totals.allocated_bytes)} hint="Sum of all school limits" />
        {d.money && <><Kpi label="Storage revenue received" value={money(d.collected_paise)} hint={`This month so far, to bill: ${money(d.estimated_month_paise)}`} />
          <Kpi label="Pending storage payments" value={money(d.money.pending_paise)} tone={d.money.overdue_count ? 'bad' : undefined} hint={`${d.money.pending_count} unpaid, ${d.money.overdue_count} overdue`} /></>}
        <Kpi label="Database size" value={fmtBytes(d.database.size_bytes)} hint="Whole platform, measured" />
        <Kpi label="Database requests" value={fmtNum(d.database.transactions)} hint={d.database.transactions_since ? `since ${fmtDate(d.database.transactions_since)}` : 'since the database started'} />
        <Kpi label="Uploads" value={fmtNum(d.activity.uploaded_images + d.activity.uploaded_files)} hint={`${fmtNum(d.activity.uploaded_images)} images, ${fmtNum(d.activity.uploaded_files)} files, ${gb(d.activity.uploaded_bytes)}`} />
        <Kpi label="Deleted" value={fmtNum(d.activity.deleted_items)} hint={gb(d.activity.deleted_bytes)} />
        <Kpi label="Data transfer" value={<span className="na">Not available</span>} hint="The host does not report it here" />
      </div>
      <div className="grid-2">
        <Card title="Storage used by all schools"><Chart data={d.trend.map((t) => ({ ...t, used_bytes: Number(t.used_bytes) / 1073741824 }))} x="day" series={[{ key: 'used_bytes', label: 'Used (GB)' }]} format={(v) => v.toLocaleString('en-IN', { maximumFractionDigits: 1 })} emptyLabel="No measurements in this range." /></Card>
        {d.revenue ? <Card title="Storage revenue by month"><Chart kind="bar" data={d.revenue} x="month" xFormat={monthName} series={[{ key: 'billed_paise', label: 'Invoiced' }, { key: 'collected_paise', label: 'Received' }]} format={(v) => money(v)} emptyLabel="No storage invoices or payments yet." /></Card>
          : <Card title="Highest use"><BarList items={top.slice(0, 8).map((s) => ({ label: s.school_name, value: s.used_bytes }))} format={gb} /></Card>}
        {d.revenue && <Card title="Highest use" actions={<Link className="btn btn-sm" to={`${USAGE}/schools`}>All schools</Link>}><BarList items={top.slice(0, 8).map((s) => ({ label: s.school_name, value: s.used_bytes }))} format={gb} /></Card>}
        <Card title="Schools near their limit" subtitle={waiting ? `${waiting} storage request${waiting === 1 ? '' : 's'} waiting for your decision` : undefined}>
          {near.length ? <ul className="near">{near.slice(0, 7).map((s) => <li key={s.school_id}><Link to={`${USAGE}/schools/${s.school_id}`}>{s.school_name}</Link><small className="muted">{gb(s.used_bytes)} of {gb(s.allocated_bytes)}</small><UsageBar row={s} /></li>)}</ul> : <Empty title="No school is close to its limit" />}</Card>
      </div>
      {d.billing_activity && <Card title="Recent billing activity">{d.billing_activity.length ? <ul className="feed">{d.billing_activity.map((a, i) => { const Icon = ICON[a.kind]; return <li key={i}><Icon size={15} /><span><Link to={`${USAGE}/schools/${a.school_id}`}>{a.school_name}</Link> {a.kind === 'invoice' ? `was sent invoice ${a.text}` : a.kind === 'payment' ? `paid, reference ${a.text}` : `asked for ${gb(a.bytes)} more storage (${a.status})`}</span><b>{a.amount_paise !== undefined ? money(a.amount_paise) : ''}</b><small className="muted">{fmtAgo(a.at)}</small></li> })}</ul> : <Empty title="No billing activity yet" />}</Card>}
    </>}
  </>
}
