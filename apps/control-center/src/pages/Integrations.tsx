import { useState, type ReactNode } from 'react'
import { ExternalLink, Pencil, Plus, RefreshCw, Unlink } from 'lucide-react'
import { api } from '../lib/api'
import { fmtAgo, fmtBytes, fmtDate, fmtNum, sentence } from '../lib/format'
import { providerLinks, type Integration, type Kind } from '../lib/integrations'
import type { Product } from '../lib/products'
import { useApi } from '../lib/useApi'
import { ActionDialog, Badge, Card, Empty, ErrorState, KV, Kpi, Note, PageHeader, PageLoading } from '../components/ui'

type Links = { can_manage: boolean; app_url: string | null; items: Integration[] }
type Check = {
  id: string; status: 'ok' | 'down' | 'paused' | 'unknown'; latency_ms: number | null; missing?: string; error?: string
  usage?: { database_bytes: number; version: string; tables: number; buckets: number; files: number; file_bytes: number }
  deployment?: { state: string | null; created?: number; commit?: string | null }
}
const PROVIDER = { supabase: 'Supabase', vercel: 'Vercel', other: 'Other' }
const TEXT: Record<Kind, { title: string; what: string }> = {
  database: { title: 'Database', what: 'database project' },
  storage: { title: 'Storage', what: 'file storage project' },
  hosting: { title: 'Hosting', what: 'hosting project' },
}
const STATE: Record<Check['status'], [string, string]> = { ok: ['ok', 'Working'], down: ['down', 'Not working'], paused: ['warn', 'Paused'], unknown: ['unknown', 'Not checked'] }

/** One integration page of a product: the project behind it, its state now, and the way to it. */
export default function IntegrationsPage({ product: p, kind }: { product: Product; kind: Kind }) {
  const links = useApi<Links>('products.integrations', { p_slug: p.slug })
  const live = useApi<{ checked_at: string; checks: Check[] }>('products.integrations_check', { p_slug: p.slug })
  const [edit, setEdit] = useState<Integration | 'new' | null>(null), [remove, setRemove] = useState<Integration | null>(null)
  const d = links.data, items = d?.items.filter((i) => i.kind === kind) ?? [], t = TEXT[kind]
  const reload = async () => { await Promise.all([links.reload(), live.reload()]) }
  return (
    <>
      <PageHeader title={t.title} description={`The ${t.what} that belongs to ${p.name}.`}
        actions={<>{d?.can_manage && <button className="btn" onClick={() => setEdit('new')}><Plus size={15} />Link a project</button>}<button className="icon-btn" onClick={reload} aria-label="Check again" title="Check again"><RefreshCw size={16} /></button></>} />
      <ErrorState error={links.error} retry={links.reload} />
      {!d && links.loading && <PageLoading />}
      {d && !items.length && <Empty title={`No ${t.what} linked`}>{d.can_manage ? `Use “Link a project” to show the ${t.what} of ${p.name} here.` : 'The Super Owner can link one.'}</Empty>}
      {items.map((i) => <Project key={i.id} i={i} appUrl={d!.app_url} check={live.data?.checks.find((c) => c.id === i.id)} checkedAt={live.data?.checked_at} checking={live.loading} failed={live.error?.message}
        edit={d!.can_manage ? () => setEdit(i) : undefined} remove={d!.can_manage ? () => setRemove(i) : undefined} />)}
      {edit && <LinkDialog product={p} kind={kind} item={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={reload} />}
      {remove && <ActionDialog title={`Unlink ${remove.project_name}?`} danger confirmLabel="Unlink" onClose={() => setRemove(null)}
        description={`Only the link in the Control Center is removed. The project at ${PROVIDER[remove.provider]} and its data stay as they are.`}
        onConfirm={async (reason) => { await api('products.integration_action', { p_action: 'remove', p_params: { slug: p.slug, id: remove.id }, p_reason: reason }); await reload() }} />}
    </>
  )
}

function Project({ i, appUrl, check: c, checkedAt, checking, failed, edit, remove }: { i: Integration; appUrl: string | null; check?: Check; checkedAt?: string; checking: boolean; failed?: string; edit?: () => void; remove?: () => void }) {
  const [tone, label] = c ? STATE[c.status] : ['unknown', checking ? 'Checking…' : 'Not checked'], u = c?.usage, dep = c?.deployment
  const counted = u || (checking && !c), wait = 'Checking…'   // no empty boxes when the numbers cannot be read
  return (
    <Card title={i.project_name} subtitle={PROVIDER[i.provider]} actions={<><Badge value={tone} label={label} />{edit && <button className="btn btn-sm" onClick={edit}><Pencil size={13} />Edit</button>}{remove && <button className="btn btn-sm" onClick={remove}><Unlink size={13} />Unlink</button>}</>}>
      <div className="stack">
        <div className="row-gap wrap">{providerLinks(i).map(([text, href], n) => <a key={href} className={`btn btn-sm ${n ? '' : 'btn-primary'}`} href={href} target="_blank" rel="noreferrer"><ExternalLink size={14} />{text}</a>)}</div>
        {i.kind === 'database' && counted && <div className="kpis"><Kpi label="Database size" value={u ? fmtBytes(u.database_bytes) : wait} /><Kpi label="Tables" value={u ? fmtNum(u.tables) : wait} /><Kpi label="Postgres version" value={u?.version ?? wait} /></div>}
        {i.kind === 'storage' && counted && <div className="kpis"><Kpi label="Files" value={u ? fmtNum(u.files) : wait} /><Kpi label="Space used by files" value={u ? fmtBytes(u.file_bytes) : wait} /><Kpi label="Storage folders" value={u ? fmtNum(u.buckets) : wait} hint="Supabase calls these buckets" /></div>}
        <KV items={[
          ...(i.kind === 'hosting' ? [['Live address', appUrl ? <a key="a" href={appUrl} target="_blank" rel="noreferrer">{appUrl.replace(/^https:\/\//, '')}</a> : 'Not set'] as [string, ReactNode]] : []),
          ...(i.project_ref ? [[i.provider === 'supabase' ? 'Project ID' : 'Project', <code key="r">{i.project_ref}</code>] as [string, ReactNode]] : []),
          ...(i.team ? [['Team', i.team] as [string, ReactNode]] : []),
          ...(i.region ? [['Region', i.region] as [string, ReactNode]] : []),
          ...(dep ? [['Last live version', dep.state ? `${sentence(dep.state.toLowerCase())}, ${fmtDate(dep.created ? new Date(dep.created).toISOString() : null, true)}${dep.commit ? ` (${dep.commit})` : ''}` : 'None yet'] as [string, ReactNode]] : []),
          ['Answer time', c?.latency_ms != null ? `${fmtNum(c.latency_ms)} ms` : '—'],
          ['Checked', checkedAt ? fmtAgo(checkedAt) : '—'],
        ]} />
        {i.note && <Note>{i.note}</Note>}
        {(c?.error || failed) && <Note tone="warn">{c?.error ?? failed}</Note>}
        {c?.missing && <Note><span>{c.missing === 'VERCEL_API_TOKEN' ? 'To show the last live version here, add' : 'To show sizes and counts here, add'} the <code>{c.missing}</code> secret to the platform-admin function in Supabase. The links above work without it.</span></Note>}
      </div>
    </Card>
  )
}

function LinkDialog({ product, kind, item, onClose, onDone }: { product: Product; kind: Kind; item?: Integration; onClose: () => void; onDone: () => Promise<void> }) {
  const [f, setF] = useState({
    provider: item?.provider ?? (kind === 'hosting' ? 'vercel' : 'supabase'), project_name: item?.project_name ?? '', project_ref: item?.project_ref ?? '',
    team: item?.team ?? '', region: item?.region ?? '', dashboard_url: item?.dashboard_url ?? '', note: item?.note ?? '',
  })
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const field = (k: keyof typeof f, label: string, placeholder = '', max = 80) => <label className="field"><span>{label}</span><input value={f[k]} onChange={(e) => set(k, e.target.value)} placeholder={placeholder} maxLength={max} /></label>
  const known = f.provider !== 'other'
  const submit = async (reason: string) => {
    if (f.project_name.trim().length < 2) throw new Error('Enter the project name.')
    if (f.provider === 'supabase' && !/^[a-z0-9]{20}$/.test(f.project_ref.trim())) throw new Error('The Supabase project ID has 20 lower-case letters and digits. You find it in the address of the project.')
    if (f.provider === 'vercel' && (!f.project_ref.trim() || !f.team.trim())) throw new Error('Enter the Vercel project and team, as in vercel.com/team/project.')
    if (!known && !/^https:\/\//.test(f.dashboard_url)) throw new Error('The link must start with https://')
    await api('products.integration_action', { p_action: 'save', p_reason: reason, p_params: {
      slug: product.slug, kind, ...(item ? { id: item.id } : {}), provider: f.provider, project_name: f.project_name, note: f.note, region: f.region,
      project_ref: known ? f.project_ref : '', team: f.provider === 'vercel' ? f.team : '', dashboard_url: known ? '' : f.dashboard_url,
    } })
    await onDone()
  }
  return (
    <ActionDialog title={item ? `Edit ${item.project_name}` : `Link a ${TEXT[kind].what} to ${product.name}`} confirmLabel={item ? 'Save' : 'Link project'} onClose={onClose} onConfirm={submit}
      description="Enter names and addresses only. Never enter a password, key or connection string here.">
      <div className="grid-2">
        <label className="field"><span>Provider</span><select value={f.provider} onChange={(e) => set('provider', e.target.value)}><option value={kind === 'hosting' ? 'vercel' : 'supabase'}>{kind === 'hosting' ? 'Vercel' : 'Supabase'}</option><option value="other">Other</option></select></label>
        {field('project_name', 'Project name')}
        {f.provider === 'supabase' && field('project_ref', 'Project ID', '20 letters and digits', 20)}
        {f.provider === 'vercel' && <>{field('project_ref', 'Project in the address', 'my-shop')}{field('team', 'Team in the address', 'my-team')}</>}
        {!known && field('dashboard_url', 'Link to the project', 'https://…', 300)}
        {field('region', 'Region (optional)', 'ap-south-1', 40)}
      </div>
      {field('note', 'Note (optional)', '', 300)}
    </ActionDialog>
  )
}
