import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, ChevronRight, CircleCheckBig, CloudDownload, CreditCard, Inbox, Mail, Plus, ServerCrash, ShieldAlert, type LucideIcon } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { useApi } from '../lib/useApi'
import { fmtAgo, fmtInr, fmtNum, sentence } from '../lib/format'
import { productBase, shortName, useProducts } from '../lib/products'
import { Board, type Node, type State } from '../components/Board'
import { Card, ErrorState, PageLoading } from '../components/ui'
import { ProductCard, ProductDialog } from './Products'

type Check = { component: string; status: string; checked_at: string }
type Past = { component: string; status: string; checked_at: string }
type Need = { id: string; icon: LucideIcon; tone: 'down' | 'degraded' | ''; text: string; hint: string; to: string }

const n = (count: number, one: string, many = `${one}s`) => `${fmtNum(count)} ${count === 1 ? one : many}`
const stateOf = (list: Check[]): State => { const known = list.filter((h) => ['ok', 'degraded', 'down'].includes(h.status)); return !known.length ? 'off' : known.some((h) => h.status === 'down') ? 'down' : known.some((h) => h.status === 'degraded') ? 'degraded' : 'ok' }
const FN = 'Edge function: '
/** Technical checks in the words of the person who reads the board. */
const GROUPS: { id: string; name: string; pick: (c: string) => boolean; many?: boolean }[] = [
  { id: 'db', name: 'Database', pick: (c) => c === 'Database' },
  { id: 'auth', name: 'Sign-in', pick: (c) => c === 'Auth' },
  { id: 'files', name: 'File storage', pick: (c) => c === 'Storage' },
  { id: 'live', name: 'Live updates', pick: (c) => c === 'Realtime' },
  { id: 'fn', name: 'Server functions', pick: (c) => c.startsWith(FN), many: true },
  { id: 'web', name: 'Websites', pick: (c) => !c.startsWith(FN) && !['Database', 'Auth', 'Storage', 'Realtime'].includes(c), many: true },
]

/** The last two days in 16 steps of three hours; the worst result of each step counts. */
function beat(past: Past[] | undefined, pick: (c: string) => boolean): State[] | undefined {
  if (!past?.length) return undefined
  const mine = past.filter((h) => pick(h.component)), now = Date.now()
  return Array.from({ length: 16 }, (_, i) => stateOf(mine.filter((h) => { const age = (now - new Date(h.checked_at).getTime()) / 108e5; return age >= 15 - i && age < 16 - i })))
}

/** RADX as a whole: is everything running, what needs a person, and how each product is doing. */
export function CompanyOverview() {
  const { products, canManage, error: productsError, reload } = useProducts()
  const { can } = useAuth()
  const [adding, setAdding] = useState(false)
  const { data: d, error, reload: again } = useApi<any>('overview', {})
  const { data: health } = useApi<any>(can('health.read') ? 'health.overview' : null)
  const { data: soft } = useApi<any>(can('releases.read') ? 'software.list' : null)
  if (error) return <ErrorState error={error} retry={again} />
  if (!products || !d) return <PageLoading />

  const checks: Check[] = d.health, trouble = checks.filter((h) => h.status === 'down' || h.status === 'degraded'), down = trouble.filter((h) => h.status === 'down')
  const called = (c: string) => c.replace(FN, '')
  const open = (perm: string, to: string) => can(perm) ? to : '/'
  const waiting = (soft?.products ?? []).filter((p: any) => { const newest = p.versions.find((v: any) => !v.withdrawn); return newest && !newest.is_live })   // the same rule as on Software Updates
  const needs = ([
    ...trouble.map((h) => ({ id: h.component, icon: ServerCrash, tone: h.status, text: `${called(h.component)} is ${h.status === 'down' ? 'not working' : 'slow or partly working'}`, hint: `Checked ${fmtAgo(h.checked_at)}`, to: open('health.read', '/dependencies') })),
    d.security_open > 0 && { id: 'sec', icon: ShieldAlert, tone: 'down', text: `${n(d.security_open, 'security event')} to review`, hint: 'Open or under investigation', to: open('security.read', '/security') },
    d.revenue.failed > 0 && { id: 'fail', icon: CreditCard, tone: 'degraded', text: `${n(d.revenue.failed, 'payment')} failed`, hint: 'The school may need help to pay again', to: open('billing.read', '/p/acadamix/billing') },
    d.schools.pending_payment > 0 && { id: 'pay', icon: CreditCard, tone: '', text: `${n(d.schools.pending_payment, 'school')} still to pay`, hint: 'Waiting for the first payment', to: open('billing.read', '/p/acadamix/billing') },
    d.schools.expired > 0 && { id: 'exp', icon: Building2, tone: 'degraded', text: `${n(d.schools.expired, 'school')} with an expired plan`, hint: 'Renew the plan or extend the trial', to: open('schools.read', '/p/acadamix/schools') },
    d.requests_open > 0 && { id: 'req', icon: Inbox, tone: '', text: `${n(d.requests_open, 'request')} from schools`, hint: 'New, under review or in progress', to: open('requests.read', '/p/acadamix/requests') },
    d.email.failed > 0 && { id: 'mail', icon: Mail, tone: 'degraded', text: `${n(d.email.failed, 'email')} not delivered`, hint: 'In the last 30 days', to: open('emails.read', '/emails') },
    ...waiting.map((p: any) => ({ id: p.code, icon: CloudDownload, tone: '', text: `${p.name} has an update ready`, hint: 'Install it from Software Updates', to: '/software-updates' })),
  ] as (Need | false)[]).filter((x): x is Need => Boolean(x))

  const phones = (code: string) => (soft?.installs ?? []).filter((x: any) => x.code === code).reduce((s: number, x: any) => s + Number(x.total), 0)
  const shown = products.filter((p) => p.status !== 'retired')
  const columns: { title: string; nodes: Node[] }[] = [
    { title: 'Shared services', nodes: GROUPS.map((g): Node => { const mine = checks.filter((h) => g.pick(h.component)), bad = mine.filter((h) => h.status === 'down' || h.status === 'degraded')
      return { id: g.id, name: g.name, state: stateOf(mine), to: can('health.read') ? '/dependencies' : undefined, beat: beat(health?.history, g.pick), note: !mine.length ? 'Not checked yet' : bad.length ? bad.map((h) => called(h.component)).join(', ') : g.many ? `${n(mine.filter((h) => h.status === 'ok').length, 'check')} passed` : undefined } }) },
    { title: 'Products', nodes: shown.map((p): Node => ({ id: p.slug, name: shortName(p), note: p.status === 'live' ? undefined : p.status === 'planned' ? 'Planned' : 'In development', state: p.status === 'live' ? 'ok' : 'off', to: productBase(p.slug) })) },
    { title: 'In use by', nodes: [
      { id: 'schools', name: 'Schools', note: `${fmtNum(d.schools.active)} active`, value: fmtNum(d.schools.total), state: d.schools.total ? 'ok' : 'off', to: can('schools.read') ? '/p/acadamix/schools' : undefined },
      { id: 'students', name: 'Students', value: fmtNum(d.people.students), state: d.people.students ? 'ok' : 'off' },
      ...(soft ? [
        { id: 'parents', name: 'Parent phones', value: fmtNum(phones('parent_portal')), state: phones('parent_portal') ? 'ok' : 'off', to: '/software-updates' },
        { id: 'buses', name: 'Bus phones', value: fmtNum(phones('bus_portal')), state: phones('bus_portal') ? 'ok' : 'off', to: '/software-updates' }] as Node[] : []),
    ] },
  ]
  const others = needs.length - trouble.length
  const lead = down.length ? `${down.length === 1 ? called(down[0].component) : `${fmtNum(down.length)} services`} ${down.length === 1 ? 'is' : 'are'} not working`
    : trouble.length ? `${trouble.length === 1 ? 'One service is' : `${fmtNum(trouble.length)} services are`} slow, the rest is running` : checks.length ? 'Everything is running' : 'No health check has run yet'

  return (
    <>
      <div className="lead">
        <div><h1>{lead}</h1><p>{others > 0 ? `${n(others, trouble.length ? 'other thing' : 'thing')} ${others === 1 ? 'needs' : 'need'} you.` : trouble.length ? 'Nothing else needs you.' : 'Nothing needs you right now.'}{checks[0] && ` Last checked ${fmtAgo(checks.reduce((a, h) => h.checked_at > a ? h.checked_at : a, checks[0].checked_at))}.`}</p></div>
        {canManage && <button className="btn" onClick={() => setAdding(true)}><Plus size={16} />Add product</button>}
      </div>
      <Board columns={columns} />
      {productsError && <ErrorState error={new Error(productsError)} retry={reload} />}
      <div className="grid-2-1">
        <Card title="Needs you">
          {needs.length ? <ul className="need">{needs.map((x) => <li key={x.id}><Link to={x.to}><x.icon size={19} aria-hidden style={{ color: x.tone === 'down' ? 'var(--bad)' : x.tone === 'degraded' ? 'var(--warn)' : undefined }} /><span><strong>{x.text}</strong><small>{x.hint}</small></span><ChevronRight size={16} aria-hidden /></Link></li>)}</ul>
            : <div className="calm"><CircleCheckBig size={26} aria-hidden /><div><strong>Nothing is waiting for you</strong>Failed payments, requests, security events and slow services appear here.</div></div>}
        </Card>
        <Card title="Money, last 30 days">
          <strong className="big">{fmtInr(d.revenue.in_range)}</strong><p>received from schools</p>
          <dl className="sums">
            <div><dt>All time</dt><dd>{fmtInr(d.revenue.total)}</dd></div>
            <div><dt>Each month from plans</dt><dd>{d.mrr.value === null ? 'No paid plan yet' : fmtInr(d.mrr.value)}</dd></div>
            <div><dt>Schools on a paid plan</dt><dd>{fmtNum(d.schools.paid_active)}</dd></div>
            <div><dt>Schools on trial</dt><dd>{fmtNum(d.schools.trial)}</dd></div>
          </dl>
        </Card>
      </div>
      <div className="product-grid" style={{ margin: 0 }}>{shown.map((p) => <ProductCard key={p.slug} p={p} />)}</div>
      {d.recent_events.length > 0 && <Card title="Latest activity" actions={can('logs.read') && <Link className="btn btn-sm" to="/logs">All logs</Link>}>
        <ul className="list">{d.recent_events.slice(0, 6).map((e: any) => <li key={e.id}><span><strong style={{ fontWeight: 600 }}>{sentence(e.type)}</strong>{(e.payload?.school_name ?? e.payload?.title) && <span className="muted">, {e.payload?.school_name ?? e.payload?.title}</span>}</span><small className="muted nowrap">{fmtAgo(e.at)}</small></li>)}</ul>
      </Card>}
      {adding && <ProductDialog onClose={() => setAdding(false)} onDone={reload} />}
    </>
  )
}
