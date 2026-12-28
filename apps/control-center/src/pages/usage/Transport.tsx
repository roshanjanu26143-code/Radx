import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Pencil } from 'lucide-react'
import { api } from '../../lib/api'
import { fmtAgo, fmtDate, fmtNum, sentence } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Chart } from '../../components/Chart'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, Kpi, KV, Note, PageHeader, PageLoading, type Column } from '../../components/ui'
import { Field, money, MoneyInput, toast } from '../subscriptions/shared'
import { monthName, USAGE } from './shared'

type Terms = { price_paise: number; bus_limit: number | null; student_limit: number | null; gps_seconds: number; daily_announcements: number | null; daily_gps: number | null }
type Pack = Terms & { code: string; name: string; by_radx: boolean; active: boolean; schools?: number }
type Limit = { key: 'buses' | 'students' | 'announcements' | 'gps'; used: number; limit: number; percent: number }
type Request = { id: string; package_code: string; name: string; from_name: string; price_paise: number; note: string | null; created_at: string }
type Row = Omit<Terms, 'price_paise'> & {
  school_id: string; school_name: string; account_status: string; package_code: string; name: string; enforcement: 'monitor' | 'enforce'; price_paise?: number; month_paise?: number; paid_from: string | null
  pending?: (Terms & { package_code: string }) | null; pending_from: string | null; pending_name: string | null; buses: number; active_buses: number; students: number; announcements_today: number; gps_today: number
  limits: Limit[]; percent: number; fullest: Limit['key'] | null; phones: number; request: Request | null
}
type Day = { day: string; announcements: number; gps: number }
type Overview = { can_edit: boolean; money: boolean; schools: Row[]; packages: Pack[]; revenue_paise: number | null; months: { month: string; amount_paise: number }[] | null; days: Day[] }
type School = { can_edit: boolean; money: boolean; school: Row; days: Day[]; packages: Pack[]; charges: { month: string; package: string; amount_paise: number; status: string }[] | null; history: { at: string; type: string; by: string; details: Record<string, unknown> | null }[] }

const BASE = `${USAGE}/transport`
const act = (action: string, params: Record<string, unknown>, reason: string) => api('transport.action', { p_action: action, p_params: params, p_reason: reason })
const WHAT: Record<Limit['key'], string> = { buses: 'Active buses', students: 'Bus students', announcements: 'Announcements today', gps: 'GPS updates today' }
const count = (n: number | null, one: string, many: string) => (n === null ? `Unlimited ${many}` : `${fmtNum(n)} ${n === 1 ? one : many}`)
const termsText = (t: Terms, withMoney = true) => `${withMoney ? `${money(t.price_paise)} a month, ` : ''}${count(t.bus_limit, 'active bus', 'active buses')}, ${count(t.student_limit, 'bus student', 'bus students')}, GPS every ${t.gps_seconds} seconds`

/** Always text and colour together. 80 and 100 percent are the two alert steps. */
function Use({ row }: { row: Pick<Row, 'percent' | 'fullest'> }) {
  if (!row.fullest) return <span className="muted small">No limit</span>
  const [tone, label] = row.percent >= 100 ? ['bad', 'Limit reached'] : row.percent >= 80 ? ['warn', 'Almost full'] : ['good', 'Normal']
  return <div className="tuse"><div className="ubar" role="meter" aria-label={WHAT[row.fullest]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, row.percent)}><i className={tone} style={{ width: `${Math.min(100, row.percent)}%` }} /></div>
    <div className="ubar-text"><span>{row.percent}% of {WHAT[row.fullest].toLowerCase()}</span><b className={`tone-${tone}`}>{label}</b></div></div>
}

export function TransportUsage() {
  const { data: d, error, loading, reload } = useApi<Overview>('transport.overview')
  const [edit, setEdit] = useState<Pack | null>(null), [change, setChange] = useState<Row | null>(null), [decide, setDecide] = useState<Row | null>(null), [pack, setPack] = useState(''), [use, setUse] = useState('')
  const rows = d?.schools.filter((s) => (!pack || s.package_code === pack) && (!use || (use === 'request' ? !!s.request : use === 'full' ? s.percent >= 100 : s.percent >= 80 && s.percent < 100))).sort((a, b) => Number(!!b.request) - Number(!!a.request) || b.percent - a.percent || a.school_name.localeCompare(b.school_name)) ?? []
  const sum = (k: 'active_buses' | 'buses' | 'students' | 'announcements_today' | 'gps_today') => d?.schools.reduce((n, s) => n + s[k], 0) ?? 0
  const waiting = d?.schools.filter((s) => s.request) ?? [], full = d?.schools.filter((s) => s.percent >= 100).length ?? 0, high = d?.schools.filter((s) => s.percent >= 80 && s.percent < 100).length ?? 0
  const columns: Column<Row>[] = [
    { key: 'school_name', label: 'School', width: '190px', render: (s) => <Link to={`${BASE}/${s.school_id}`}>{s.school_name}<small className="muted block">{s.school_id}</small></Link>, csv: (s) => s.school_name },
    { key: 'school_id', label: 'School ID', exportOnly: true },
    { key: 'name', label: 'Package', render: (s) => <>{s.name}{s.pending_name && s.pending_from && <small className="muted block">{s.pending_name === s.name ? 'New terms' : s.pending_name} from {fmtDate(s.pending_from)}</small>}</>, csv: (s) => s.name },
    { key: 'buses', label: 'Buses', align: 'right', render: (s) => <span className="nowrap">{fmtNum(s.active_buses)} active<small className="muted block">{fmtNum(s.buses)} registered</small></span>, sort: (s) => s.active_buses, csv: (s) => s.buses },
    { key: 'active_buses', label: 'Active buses', exportOnly: true },
    { key: 'students', label: 'Bus students', align: 'right', render: (s) => fmtNum(s.students) },
    { key: 'announcements_today', label: 'Announced today', align: 'right', render: (s) => fmtNum(s.announcements_today) },
    { key: 'gps_today', label: 'GPS today', align: 'right', render: (s) => fmtNum(s.gps_today) },
    { key: 'percent', label: 'Use', width: '190px', render: (s) => <Use row={s} />, csv: (s) => `${s.percent}%` },
    ...(d?.money ? [{ key: 'price_paise', label: 'Per month', align: 'right' as const, render: (s: Row) => money(s.price_paise), csv: (s: Row) => (s.price_paise ?? 0) / 100 }] : []),
    ...(d?.can_edit ? [{ key: 'actions', label: '', render: (s: Row) => s.request ? <button className="btn btn-sm btn-primary" onClick={() => setDecide(s)}>Answer</button> : <button className="btn btn-sm" aria-label={`Change package of ${s.school_name}`} onClick={() => setChange(s)}>Change</button>, csv: () => '' }] : []),
  ]
  return <>
    <PageHeader title="Transport usage and billing" description="Counts and money only. RADX does not see where a bus is, and no child or parent." />
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && <>
      <div className="kpis kpis-5">
        <Kpi label="Active buses" value={fmtNum(sum('active_buses'))} hint={`${fmtNum(sum('buses'))} registered`} />
        <Kpi label="Bus students" value={fmtNum(sum('students'))} hint={`in ${fmtNum(d.schools.filter((s) => s.students).length)} schools`} />
        <Kpi label="Announcements today" value={fmtNum(sum('announcements_today'))} hint="Spoken by the phones of parents" />
        <Kpi label="GPS updates today" value={fmtNum(sum('gps_today'))} hint="Positions kept during trips" />
        {d.money && <Kpi label="Monthly revenue" value={money(d.revenue_paise)} hint="Packages paid this month" />}
        <Kpi label="Near or at a limit" value={fmtNum(high + full)} tone={full ? 'bad' : high ? 'warn' : undefined} hint={`${high} from 80%, ${full} at 100%`} />
      </div>
      {waiting.length > 0 && <Card title="Package requests"><ul className="list">{waiting.map((s) => <li key={s.school_id}><span><Link to={`${BASE}/${s.school_id}`}>{s.school_name}</Link> asks for {s.request!.name} instead of {s.request!.from_name}{d.money && s.request!.price_paise > 0 && `, ${money(s.request!.price_paise)} a month`}<small className="muted block">{fmtAgo(s.request!.created_at)}{s.request!.note && `: ${s.request!.note}`}</small></span>{d.can_edit && <button className="btn btn-sm" onClick={() => setDecide(s)}>Answer</button>}</li>)}</ul></Card>}
      <Card title="Schools"><DataTable rows={rows} columns={columns} searchKeys={['school_name', 'school_id']} exportName="transport-usage" empty="No school matches." toolbar={<><select aria-label="Package" value={pack} onChange={(e) => setPack(e.target.value)}><option value="">All packages</option>{d.packages.map((k) => <option key={k.code} value={k.code}>{k.name}</option>)}</select><select aria-label="Use" value={use} onChange={(e) => setUse(e.target.value)}><option value="">Any use</option><option value="high">80% or more</option><option value="full">Limit reached</option><option value="request">Asked for a package</option></select></>} /></Card>
      <div className="grid-2">
        <Card title="Announcements in 30 days"><Chart kind="bar" data={d.days} x="day" series={[{ key: 'announcements', label: 'Announcements' }]} emptyLabel="No announcements yet." /></Card>
        <Card title="GPS updates in 30 days"><Chart kind="bar" data={d.days} x="day" series={[{ key: 'gps', label: 'GPS updates' }]} emptyLabel="No GPS updates yet." /></Card>
        {d.months && <Card title="Transport revenue by month" subtitle="Amounts written on the RADX invoices of the schools"><Chart kind="bar" data={d.months} x="month" xFormat={monthName} series={[{ key: 'amount_paise', label: 'Transport packages' }]} format={(v) => money(v)} emptyLabel="No transport package has been charged yet." /></Card>}
      </div>
      <Card title="Packages" subtitle="A new price or limit counts for schools that choose the package from now on. Present schools keep their terms unless you apply the change to them.">
        <div className="tpacks">{d.packages.map((k) => <section key={k.code} className={k.active ? '' : 'off'}><header><h4>{k.name}</h4>{d.can_edit && <button className="icon-btn" aria-label={`Edit ${k.name}`} title={`Edit ${k.name}`} onClick={() => setEdit(k)}><Pencil size={15} /></button>}</header>
          <strong>{k.by_radx ? 'By agreement' : money(k.price_paise)}</strong><ul><li>{count(k.bus_limit, 'active bus', 'active buses')}</li><li>{count(k.student_limit, 'bus student', 'bus students')}</li><li>GPS every {k.gps_seconds} seconds</li>{k.daily_announcements !== null && <li>{fmtNum(k.daily_announcements)} announcements a day</li>}{k.daily_gps !== null && <li>{fmtNum(k.daily_gps)} GPS updates a day</li>}</ul><small className="muted">{k.active ? `${fmtNum(k.schools)} school${k.schools === 1 ? '' : 's'}` : 'Not offered'}</small></section>)}</div></Card>
    </>}
    {edit && <EditPackage pack={edit} onClose={() => setEdit(null)} done={reload} />}
    {change && d && <ChangePackage row={change} packages={d.packages.filter((k) => k.active)} onClose={() => setChange(null)} done={reload} />}
    {decide && <Decide row={decide} onClose={() => setDecide(null)} done={reload} />}
  </>
}

/** An empty limit means unlimited. */
function TermFields({ t, set, price = true }: { t: Terms; set: (t: Terms) => void; price?: boolean }) {
  const n = (k: keyof Terms, label: string, hint = 'Empty: unlimited') => <Field label={label} hint={hint}><input inputMode="numeric" value={t[k] ?? ''} placeholder="Unlimited" onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); set({ ...t, [k]: v ? Number(v) : null }) }} /></Field>
  return <><div className="grid-2">{price && <Field label="Price a month"><MoneyInput label="Price a month" value={t.price_paise} onChange={(v) => set({ ...t, price_paise: v ?? 0 })} /></Field>}{n('gps_seconds', 'GPS update every (seconds)', '5 to 120. The driving interval of the phone is never shorter than this.')}{n('bus_limit', 'Active buses')}{n('student_limit', 'Bus students')}{n('daily_announcements', 'Announcements a day')}{n('daily_gps', 'GPS updates a day')}</div><small className="muted">Daily numbers only raise alerts. An announcement or a position is never held back because of them.</small></>
}
const pick = (t: Terms): Terms => ({ price_paise: t.price_paise, bus_limit: t.bus_limit, student_limit: t.student_limit, gps_seconds: t.gps_seconds, daily_announcements: t.daily_announcements, daily_gps: t.daily_gps })

function EditPackage({ pack, onClose, done }: { pack: Pack; onClose: () => void; done: () => Promise<void> }) {
  const [t, setT] = useState<Terms>(pick(pack)), [name, setName] = useState(pack.name), [active, setActive] = useState(pack.active), [apply, setApply] = useState(false)
  return <ActionDialog title={`Edit ${pack.name}`} confirmLabel="Save package" onClose={onClose} onConfirm={async (reason) => { await act('save_package', { code: pack.code, name, ...t, active, apply }, reason); toast('Package saved'); await done() }}>
    <Field label="Name"><input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field>
    <TermFields t={t} set={setT} price={pack.code !== 'FREE'} />
    {pack.code !== 'FREE' && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Offer this package to schools</label>}
    {!pack.by_radx && !!pack.schools && <label className="check"><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} />Also change the {pack.schools} school{pack.schools === 1 ? '' : 's'} on this package, from next month. Each school is told.</label>}
  </ActionDialog>
}

function ChangePackage({ row, packages, onClose, done }: { row: Row; packages: Pack[]; onClose: () => void; done: () => Promise<void> }) {
  const [code, setCode] = useState(packages.find((k) => k.code !== row.package_code)?.code ?? row.package_code), k = packages.find((x) => x.code === code)!, [t, setT] = useState<Terms>({ ...pick(k), ...(row.package_code === 'CUSTOM' ? pick(row as Terms) : {}) }), [enforce, setEnforce] = useState(row.enforcement === 'enforce')
  const terms = k.by_radx ? t : k, less = (a: number | null, b: number | null) => (a ?? Infinity) < (b ?? Infinity), smaller = less(terms.bus_limit, row.bus_limit) || less(terms.student_limit, row.student_limit), over = less(terms.bus_limit, row.active_buses) || less(terms.student_limit, row.students)
  return <ActionDialog title="Change transport package" confirmLabel={smaller ? 'Plan downgrade' : 'Change package'} onClose={onClose} onConfirm={async (reason) => { await act('assign', { school_id: row.school_id, code, enforce, ...(k.by_radx ? t : {}) }, reason); toast(`Transport package of ${row.school_name} changed`); await done() }}
    description={<><b>{row.school_name}</b> has {row.name}: {fmtNum(row.active_buses)} active buses and {fmtNum(row.students)} bus students.</>}>
    <Field label="New package"><select value={code} onChange={(e) => setCode(e.target.value)}>{packages.map((x) => <option key={x.code} value={x.code} disabled={x.code === row.package_code && !x.by_radx && !row.pending_from}>{x.name}{x.by_radx ? ', by agreement' : `, ${money(x.price_paise)} a month`}</option>)}</select></Field>
    {k.by_radx ? <TermFields t={t} set={setT} /> : <p className="muted small">{termsText(k)}.</p>}
    <Enforce on={enforce} set={setEnforce} />
    {over && <Note tone="warn">The school already uses more than this package holds. {enforce ? 'What it has keeps running, but it cannot add buses or bus students.' : 'Nothing is blocked while limits only alert.'}</Note>}
    <Note>{smaller ? 'The smaller package starts with the next month, so nothing already paid is lost.' : 'The new limits count now.'} {terms.price_paise > 0 && `${money(terms.price_paise)} goes on the RADX invoice of the school each month, from next month. `}The school is told. No money is taken automatically.</Note>
  </ActionDialog>
}
const Enforce = ({ on, set }: { on: boolean; set: (v: boolean) => void }) => <label className="check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />Limits count: no more buses or bus students than the package holds. Off: RADX and the school are only alerted.</label>

function Decide({ row, onClose, done }: { row: Row; onClose: () => void; done: () => Promise<void> }) {
  const q = row.request!, custom = q.package_code === 'CUSTOM', [yes, setYes] = useState(true), [enforce, setEnforce] = useState(row.enforcement === 'enforce'), [t, setT] = useState<Terms>({ price_paise: 0, bus_limit: null, student_limit: null, gps_seconds: 5, daily_announcements: null, daily_gps: null })
  return <ActionDialog title="Answer package request" confirmLabel={yes ? 'Approve request' : 'Decline request'} danger={!yes} onClose={onClose} onConfirm={async (reason) => { await act('decide_request', { request_id: q.id, decision: yes ? 'approve' : 'reject', ...(yes ? { enforce, ...(custom ? t : {}) } : {}) }, reason); toast(yes ? 'Request approved' : 'Request declined'); await done() }}
    description={<><b>{row.school_name}</b> asks for {q.name} instead of {q.from_name}{q.price_paise > 0 && <> and agreed to {money(q.price_paise)} a month</>}.{q.note && <> “{q.note}”</>}</>}>
    <div className="seg" role="group" aria-label="Answer"><button type="button" aria-pressed={yes} onClick={() => setYes(true)}>Approve</button><button type="button" aria-pressed={!yes} onClick={() => setYes(false)}>Decline</button></div>
    {yes ? <>{custom && <TermFields t={t} set={setT} />}<Enforce on={enforce} set={setEnforce} /><Note>A larger package starts now and is paid from next month. A smaller one starts next month.</Note></> : <p className="muted small">The school reads your reason.</p>}
  </ActionDialog>
}

const EVENT: Record<string, string> = { 'transport.package_assigned': 'Package changed', 'transport.package_started': 'New package started', 'transport.request_rejected': 'Request declined', 'transport.change_cancelled': 'Planned change cancelled', 'transport.enforcement': 'Limits switched', 'transport.terms_changed': 'New terms planned' }
function eventNote(x: Record<string, unknown> | null) {
  if (!x) return ''
  return [typeof x.package_code === 'string' && sentence(x.package_code.toLowerCase()), typeof x.price_paise === 'number' && `${money(x.price_paise)} a month`, x.enforcement === 'enforce' ? 'Limits count' : x.enforcement === 'monitor' && 'Limits only alert', x.reason].filter(Boolean).join(', ')
}
export function TransportSchool() {
  const { id = '' } = useParams(), { data: d, error, loading, reload } = useApi<School>('transport.school', { p_school_id: id })
  const [open, setOpen] = useState<'' | 'change' | 'decide' | 'limits' | 'cancel'>(''), s = d?.school, close = () => setOpen('')
  const LIMITS: [Limit['key'], number, number | null][] = s ? [['buses', s.active_buses, s.bus_limit], ['students', s.students, s.student_limit], ['announcements', s.announcements_today, s.daily_announcements], ['gps', s.gps_today, s.daily_gps]] : []
  return <>
    <Link className="back" to={BASE}><ArrowLeft size={15} />Transport</Link>
    <PageHeader title={s?.school_name ?? 'School'} description={id} actions={d?.can_edit && s && <>{s.request ? <button className="btn btn-primary" onClick={() => setOpen('decide')}>Answer request</button> : <button className="btn btn-primary" onClick={() => setOpen('change')}>Change package</button>}</>} />
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && s && <>
      {s.request && <Note tone="warn">The school asks for {s.request.name}, {fmtAgo(s.request.created_at)}.{s.request.note && ` “${s.request.note}”`}</Note>}
      {s.pending_from && <Note>From {fmtDate(s.pending_from)}: {s.pending_name}{s.pending && `, ${termsText(s.pending)}`}. {d.can_edit && <button className="btn btn-sm" onClick={() => setOpen('cancel')}>Cancel this change</button>}</Note>}
      <div className="grid-2">
        <Card title="Use now"><ul className="tlimits">{LIMITS.map(([key, used, limit]) => <li key={key}><div className="row-between"><b>{WHAT[key]}</b><span>{fmtNum(used)}{limit !== null && ` of ${fmtNum(limit)}`}</span></div>{limit === null ? <small className="muted">No limit</small> : <Use row={{ percent: Math.round(used * 1000 / limit) / 10, fullest: key }} />}</li>)}</ul></Card>
        <Card title="Package" actions={d.can_edit && <button className="btn btn-sm" onClick={() => setOpen('limits')}>{s.enforcement === 'enforce' ? 'Only alert' : 'Make limits count'}</button>}><KV items={[['Package', s.name], ...(d.money ? [['Price a month', money(s.price_paise)], ['Paid from', s.paid_from ? fmtDate(s.paid_from) : 'Not paid']] as [string, string][] : []), ['GPS update', `Every ${s.gps_seconds} seconds at most`], ['Limits', <Badge key="e" value={s.enforcement === 'enforce' ? 'active' : 'disabled'} label={s.enforcement === 'enforce' ? 'Limits count' : 'Only alerts'} />], ['Registered buses', fmtNum(s.buses)], ['Bus phones', fmtNum(s.phones)]]} /></Card>
        <Card title="Announcements in 30 days"><Chart kind="bar" data={d.days} x="day" series={[{ key: 'announcements', label: 'Announcements' }]} emptyLabel="No announcements yet." /></Card>
        <Card title="GPS updates in 30 days"><Chart kind="bar" data={d.days} x="day" series={[{ key: 'gps', label: 'GPS updates' }]} emptyLabel="No GPS updates yet." /></Card>
        {d.charges && <Card title="Monthly charges" subtitle="They are lines of the RADX invoices of the school.">{d.charges.length ? <ul className="list">{d.charges.map((c) => <li key={c.month}><span>{monthName(c.month)}, {c.package}<small className="muted block">{sentence(c.status)}</small></span><b>{money(c.amount_paise)}</b></li>)}</ul> : <Empty title="Nothing charged yet" />}</Card>}
        <Card title="History">{d.history.length ? <ul className="list">{d.history.map((h, i) => <li key={i}><span>{EVENT[h.type] ?? sentence(h.type.replace('transport.', ''))}<small className="muted block">{eventNote(h.details)}</small></span><small className="muted">{fmtDate(h.at, true)}</small></li>)}</ul> : <Empty title="No changes yet" />}</Card>
      </div>
      {open === 'change' && <ChangePackage row={s} packages={d.packages} onClose={close} done={reload} />}
      {open === 'decide' && s.request && <Decide row={s} onClose={close} done={reload} />}
      {open === 'cancel' && <ActionDialog title="Cancel planned change" confirmLabel="Cancel the change" onClose={close} description={`${s.school_name} keeps ${s.name}. The school is told.`} onConfirm={async (reason) => { await act('cancel_pending', { school_id: id }, reason); toast('Planned change cancelled'); await reload() }} />}
      {open === 'limits' && <ActionDialog title={s.enforcement === 'enforce' ? 'Only alert at the limits' : 'Make limits count'} confirmLabel="Save" onClose={close} description={s.enforcement === 'enforce' ? 'The school can add buses and bus students above its package. Both sides are still alerted.' : 'The school cannot add active buses or bus students above its package, and its phones send positions at the interval of the package. What it has keeps running.'} onConfirm={async (reason) => { await act('enforcement', { school_id: id, enforcement: s.enforcement === 'enforce' ? 'monitor' : 'enforce' }, reason); toast('Limits saved'); await reload() }} />}
    </>}
  </>
}
