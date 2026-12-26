import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { LayoutGrid, List, Search } from 'lucide-react'
import { fmtAgo, fmtNum } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Badge, Card, DataTable, Empty, ErrorState, Note, PageHeader, PageLoading } from '../../components/ui'
import { money } from '../subscriptions/shared'
import { BillBadge, gb, STEP, USAGE, UsageBar, type SchoolRow, type StorageRequest } from './shared'

const initials = (name: string) => name.replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'S'
const PAGE = 24
type Sort = 'highest' | 'lowest' | 'percent' | 'billing' | 'name'

export function SchoolCards() {
  const { data: d, error, loading, reload } = useApi<{ schools: SchoolRow[]; requests: StorageRequest[] }>('usage.schools')
  const [q, setQ] = useState(''), [plan, setPlan] = useState(''), [use, setUse] = useState(''), [bill, setBill] = useState(''), [sort, setSort] = useState<Sort>('highest'), [table, setTable] = useState(false), [shown, setShown] = useState(PAGE)
  const billing = d?.schools.some((s) => s.billing_status !== undefined) ?? false
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    const r = (d?.schools ?? []).filter((s) => (!t || s.school_name.toLowerCase().includes(t) || s.school_id.toLowerCase().includes(t)) && (!plan || s.plan_name === plan) && (!bill || s.billing_status === bill)
      && (!use || (use === 'normal' ? s.alert_step < 2 : use === 'high' ? s.alert_step === 2 || s.alert_step === 3 : use === 'full' ? s.alert_step === 4 : !!s.pending_request_bytes)))
    const by: Record<Sort, (a: SchoolRow, b: SchoolRow) => number> = { highest: (a, b) => b.used_bytes - a.used_bytes, lowest: (a, b) => a.used_bytes - b.used_bytes, percent: (a, b) => (b.percent ?? -1) - (a.percent ?? -1), billing: (a, b) => (b.charge_paise ?? 0) - (a.charge_paise ?? 0), name: (a, b) => a.school_name.localeCompare(b.school_name) }
    return r.sort(by[sort])
  }, [d, q, plan, use, bill, sort])
  const plans = [...new Set((d?.schools ?? []).map((s) => s.plan_name).filter((x): x is string => !!x))].sort()
  return <>
    <PageHeader title="School storage" description="Counts, sizes and charges for each school. RADX cannot open a school's files or records." />
    <div className="filters">
      <div className="search"><Search size={15} /><input placeholder="School name or School ID" aria-label="Search schools" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE) }} /></div>
      <select aria-label="Package" value={plan} onChange={(e) => setPlan(e.target.value)}><option value="">All packages</option>{plans.map((p) => <option key={p}>{p}</option>)}</select>
      <select aria-label="Storage use" value={use} onChange={(e) => setUse(e.target.value)}><option value="">Any storage use</option><option value="normal">Normal</option><option value="high">High or critical</option><option value="full">Limit reached</option><option value="request">Asked for more</option></select>
      {billing && <select aria-label="Billing status" value={bill} onChange={(e) => setBill(e.target.value)}><option value="">Any billing status</option><option value="paid">Paid</option><option value="pending">Pending</option><option value="partially_paid">Partially paid</option><option value="overdue">Overdue</option><option value="waived">Waived</option><option value="none">No invoice</option></select>}
      <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}><option value="highest">Highest use</option><option value="lowest">Lowest use</option><option value="percent">Closest to limit</option>{billing && <option value="billing">Highest billing</option>}<option value="name">Name</option></select>
      <button className="icon-btn" onClick={() => setTable(!table)} aria-label={table ? 'Show cards' : 'Show table'} title={table ? 'Show cards' : 'Show table'}>{table ? <LayoutGrid size={16} /> : <List size={16} />}</button>
      {d && <span className="muted small">{rows.length} of {d.schools.length} schools</span>}
    </div>
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && (!rows.length ? <Card><Empty title="No school matches">Change the search or filters.</Empty></Card> : table ? <Card><DataTable rows={rows} exportName="school-storage" columns={[
      { key: 'school_name', label: 'School', render: (s) => <Link to={`${USAGE}/schools/${s.school_id}`}>{s.school_name}<small className="muted block">{s.school_id}</small></Link> }, { key: 'plan_name', label: 'Package' },
      { key: 'used_bytes', label: 'Used', align: 'right', render: (s) => gb(s.used_bytes), csv: (s) => gb(s.used_bytes) }, { key: 'allocated_bytes', label: 'Allocated', align: 'right', render: (s) => gb(s.allocated_bytes), csv: (s) => gb(s.allocated_bytes) }, { key: 'percent', label: 'Used %', align: 'right' },
      { key: 'images_count', label: 'Images', align: 'right', render: (s) => fmtNum(s.images_count) }, { key: 'files_count', label: 'Files', align: 'right', render: (s) => fmtNum(s.files_count) },
      ...(billing ? [{ key: 'charge_paise', label: 'This month', align: 'right' as const, render: (s: SchoolRow) => money(s.charge_paise), csv: (s: SchoolRow) => money(s.charge_paise) }, { key: 'billing_status', label: 'Billing', render: (s: SchoolRow) => <BillBadge value={s.billing_status ?? 'none'} /> }] : []),
    ]} /></Card> : <><div className="scards">{rows.slice(0, shown).map((s) => <SchoolCard key={s.school_id} s={s} />)}</div>{rows.length > shown && <button className="btn" onClick={() => setShown(shown + PAGE)}>Show more schools</button>}</>)}
  </>
}

function SchoolCard({ s }: { s: SchoolRow }) {
  const left = s.allocated_bytes === null ? null : Math.max(0, s.allocated_bytes - s.used_bytes)
  return <Link className={`scard step-${STEP[s.alert_step][0]}`} to={`${USAGE}/schools/${s.school_id}`}>
    <header><span className="sinit" aria-hidden>{initials(s.school_name)}</span><div><h3>{s.school_name}</h3><small>{s.school_id}</small></div><span className="tag">{s.plan_name ?? 'No plan'}</span></header>
    <div className="susage"><strong>{gb(s.used_bytes)}</strong><span>of {s.unlimited ? 'unlimited' : gb(s.allocated_bytes)}</span></div>
    <UsageBar row={s} />
    <dl><div><dt>Included</dt><dd>{gb(s.included_bytes)}</dd></div><div><dt>Additional</dt><dd>{gb(s.additional_bytes)}</dd></div><div><dt>Remaining</dt><dd>{left === null ? '—' : gb(left)}</dd></div>
      {s.charge_paise !== undefined && <><div><dt>Rate</dt><dd>{money(s.price_paise)}/GB</dd></div><div><dt>This month</dt><dd className="strong">{money(s.charge_paise)}</dd></div></>}<div><dt>Images, files</dt><dd>{fmtNum(s.images_count ?? 0)}, {fmtNum(s.files_count ?? 0)}</dd></div></dl>
    <footer><Badge value={s.account_status} />{s.billing_status && <BillBadge value={s.billing_status} />}{s.pending_request_bytes ? <Badge value="new" label={`Wants +${gb(s.pending_request_bytes)}`} /> : null}<small>{s.last_sync_at ? fmtAgo(s.last_sync_at) : 'Not measured yet'}</small></footer>
  </Link>
}

export function SchoolContacts() {
  const { data: d, error, loading, reload } = useApi<{ schools: SchoolRow[] }>('usage.schools')
  const [status, setStatus] = useState('')
  return <>
    <PageHeader title="School contacts" description="The contact details each school gave to RADX." />
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && <Card><DataTable rows={d.schools.filter((s) => !status || s.account_status === status)} searchKeys={['school_name', 'school_id', 'email', 'phone']} exportName="school-contacts" pageSize={20}
      toolbar={<select aria-label="Account status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All schools</option><option value="active">Active</option><option value="suspended">Suspended</option></select>} columns={[
        { key: 'school_name', label: 'School', render: (s) => <Link to={`${USAGE}/schools/${s.school_id}`}>{s.school_name}<small className="muted block">{s.school_id}</small></Link> },
        { key: 'email', label: 'Email', render: (s) => s.email ? <a href={`mailto:${s.email}`}>{s.email}</a> : <span className="muted">Not given</span> }, { key: 'phone', label: 'Phone', render: (s) => s.phone ? <a href={`tel:${s.phone}`}>{s.phone}</a> : <span className="muted">Not given</span> },
        { key: 'plan_name', label: 'Package' }, { key: 'account_status', label: 'Account', render: (s) => <Badge value={s.account_status} /> }]} />
      <Note>Users, students, records and files of a school are visible only inside that school.</Note></Card>}
  </>
}
