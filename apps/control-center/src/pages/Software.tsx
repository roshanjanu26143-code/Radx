import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, BusFront, CalendarClock, Check, CheckCircle2, CircleDashed, CloudDownload, History, Loader2, MonitorDown, Pause, Play, Plus, RotateCcw, Rocket, SlidersHorizontal, Smartphone, Trash2, Undo2, XCircle } from 'lucide-react'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, KV, Kpi, Loading, Modal, Note, PageHeader, Tabs } from '../components/ui'
import { api } from '../lib/api'
import { fmtAgo, fmtBytes, fmtDate, fmtNum } from '../lib/format'
import { useApi } from '../lib/useApi'
import { audienceText, deadlineText, emptyForm, isPartial, paramsOf, PhoneActivity, PhoneKpis, PhoneList, problemIn, SettingsDialog, SettingsFields, TypeBadge, TYPE_NAMES, type Settings } from './SoftwareRollout'
import { Field, toast, useAsk } from './subscriptions/shared'
import { CATEGORIES } from './website/Releases'

// Each app has its own versions, updates and history. This page only asks; the database decides what is allowed, and the
// deployment service (supabase/functions/software-updates) switches, checks the live address and reports the result.
type Line = { category: string; body: string }
type Version = { id: string; version: string; summary: string; notes: Line[]; withdrawn: boolean; is_live: boolean; was_live: boolean; blockers: string[]; published_at: string | null; published_by: string | null; size: number | null; build?: string; commit_message?: string; run_url?: string; channel?: string; release_status?: string; settings?: Settings }
type Build = { id: string; build: string; commit_message: string; run_url: string; size: number; created_at: string; used_by: string | null }
type Status = 'scheduled' | 'queued' | 'deploying' | 'verifying' | 'restoring' | 'succeeded' | 'failed' | 'cancelled'
type Update = { id: string; product_code: string; partial?: boolean; kind: 'update' | 'rollback'; from_version: string; to_version: string; status: Status; progress: number; step: string; error: string | null; restored: boolean | null; switched_at: string | null; verified_at: string | null; scheduled_for: string | null; reason: string; requested_email: string; created_at: string; started_at: string | null; finished_at: string | null }
type Product = { code: string; name: string; kind: 'desktop' | 'web'; live_path: string; live_version: string | null; last_updated: string | null; versions: Version[]; builds: Build[]; updates: Update[] }
type Install = { code: string; school_id: string; school_name: string; total: number; current: number; older: number; unknown: number; later: number; started: number; failed: number; last_seen: string | null; versions: { version: string; count: number }[] }
type Data = { can_manage: boolean; now: string; products: Product[]; installs: Install[] }
type Logged = Update & { logs: { at: string; level: string; message: string }[] }

const version = (action: string, params: Record<string, unknown>, reason: string) => api<Settings>('software.version', { p_action: action, p_params: params, p_reason: reason })
const act = (action: string, params: Record<string, unknown>, reason: string) => api<Update>('software.action', { p_action: action, p_params: params, p_reason: reason })
const RUNNING: Status[] = ['queued', 'deploying', 'verifying', 'restoring']
const ICON = { acadamix_desktop: MonitorDown, parent_portal: Smartphone, bus_portal: BusFront } as Record<string, typeof Smartphone>
const shown = (v: string | null) => (!v || v === 'none' ? 'Not published' : v === 'original' ? 'Original' : v)
const VersionText = ({ v }: { v: string | null }) => <strong className={shown(v).length > 9 ? 'long' : ''}>{shown(v)}</strong>
const running = (p: Product) => p.updates.find((u) => RUNNING.includes(u.status))
const planned = (p: Product) => p.updates.find((u) => u.status === 'scheduled')
const latest = (p: Product) => p.versions.find((v) => !v.withdrawn)
/** The newest version, when it is not the live one yet. */
const available = (p: Product) => { const l = latest(p); return l && !l.is_live ? l : null }
/** Versions this app can go back to. A web app can always return to the page that comes with the website. */
function earlier(p: Product): { id: string | null; version: string }[] {
  const at = p.versions.findIndex((v) => v.is_live); if (at < 0) return []
  const list: { id: string | null; version: string }[] = p.versions.slice(at + 1).filter((v) => v.was_live && !v.withdrawn && (p.kind === 'web' || ['published', 'deprecated'].includes(v.release_status ?? '')))
  return p.kind === 'web' ? [...list, { id: null, version: 'original' }] : list
}
const STATUS: Record<Status, [string, string]> = { scheduled: ['new', 'Scheduled'], queued: ['pending', 'Waiting to start'], deploying: ['pending', 'Deploying'], verifying: ['pending', 'Checking'], restoring: ['high', 'Putting back'], succeeded: ['active', 'Successful'], failed: ['failed', 'Failed'], cancelled: ['disabled', 'Cancelled'] }
const StatusBadge = ({ u }: { u: Update }) => <Badge value={STATUS[u.status][0]} label={STATUS[u.status][1]} />
const units = (code: string) => (code === 'acadamix_desktop' ? 'computers' : code === 'bus_portal' ? 'bus phones' : 'parent phones')

export default function SoftwarePage() {
  const q = useApi<Data>('software.list'), d = q.data, { reload } = q
  const [tab, setTab] = useState('versions'); const [params, setParams] = useSearchParams(); const [ask, dialog] = useAsk()
  const [start, setStart] = useState<{ p: Product; kind: 'update' | 'rollback'; to?: string } | null>(null); const [publish, setPublish] = useState<string | null>(null), [edit, setEdit] = useState<{ p: Product; v: Version } | null>(null)
  const watched = params.get('update'), busy = !!d?.products.some(running), soon = !!d?.products.some(planned)

  // while an update runs the page asks every 2 seconds; otherwise now and then, for updates that start by themselves
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void reload() }, busy ? 2000 : soon ? 10_000 : 60_000); return () => clearInterval(t) }, [busy, soon, reload])
  // tells the result of each update that this page has seen running
  const seen = useRef(new Set<string>())
  useEffect(() => {
    for (const p of d?.products ?? []) for (const u of p.updates) {
      if (RUNNING.includes(u.status)) { seen.current.add(u.id); continue }
      if (!seen.current.delete(u.id)) continue
      const text = u.status === 'succeeded' ? `${p.name}: ${shown(u.to_version)} is ${u.partial ? 'offered to the chosen phones' : 'live'} and was checked` : u.status === 'failed' ? `${p.name}: the ${u.kind} to ${shown(u.to_version)} failed` : ''
      if (text) window.dispatchEvent(new CustomEvent('radx:toast', { detail: { title: text, priority: u.status === 'failed' ? 'high' : 'low' } }))
    }
  }, [d])

  if (!d) return q.error ? <ErrorState error={q.error} retry={reload} /> : <Loading />
  const open = (id: string | null) => setParams(id ? { update: id } : {}, { replace: true })
  const cancel = (u: Update) => ask({ title: 'Cancel this update?', description: `The ${u.kind} to ${shown(u.to_version)} will not start. Nothing changes for schools.`, confirmLabel: 'Cancel the update', run: async (r) => { await act('cancel', { id: u.id }, r); toast('Update cancelled'); await reload() } })
  const phoneApps = Object.fromEntries(d.products.filter((p) => p.kind === 'web').map((p) => [p.code, p.name]))
  const ready = d.products.filter(available).length, older = d.installs.filter((i) => i.older > 0), last = d.products.flatMap((p) => p.updates).filter((u) => u.finished_at && u.status !== 'cancelled').sort((a, b) => (a.finished_at! < b.finished_at! ? 1 : -1))[0]
  const started = async (u: Update) => { seen.current.add(u.id); toast(u.status === 'scheduled' ? 'Update scheduled' : 'Update started'); await reload() }

  return <div className="subs">
    <PageHeader title="Software Updates" description="Release, update and roll back each RADX app on its own. An update counts as successful only after the live app was checked."
      actions={d.can_manage && <button className="btn" onClick={() => setPublish(d.products.find((p) => p.kind === 'web' && p.builds.some((b) => !b.used_by))?.code ?? 'parent_portal')}><Plus size={15} />Publish new version</button>} />
    {!d.can_manage && <Note>Only the RADX Super Admin can publish, update, schedule or roll back. You can look at everything here.</Note>}
    {q.error && <Note tone="warn">The page could not be refreshed: {q.error.message} What you see may be out of date.</Note>}
    <div className="kpis sw-kpis">
      <Kpi label="Updates available" value={ready} hint={ready ? 'Ready to install' : 'Every app is up to date'} tone={ready ? 'warn' : 'good'} />
      <Kpi label="Running now" value={d.products.filter(running).length} hint={soon ? 'One or more are scheduled' : 'Nothing is scheduled'} />
      <Kpi label="Schools on older versions" value={fmtNum(new Set(older.map((i) => i.school_id)).size)} hint={`${fmtNum(older.reduce((n, i) => n + i.older, 0))} phones and computers`} tone={older.length ? 'warn' : undefined} />
      <Kpi label="Last result" value={last ? (last.status === 'succeeded' ? 'Successful' : 'Failed') : 'None yet'} hint={last ? `${shown(last.to_version)}, ${fmtAgo(last.finished_at)}` : 'No update was made yet'} tone={last ? (last.status === 'succeeded' ? 'good' : 'bad') : undefined} />
    </div>
    <div className="sw-grid">{d.products.map((p) => <ProductCard key={p.code} p={p} d={d} open={open} cancel={cancel} start={(kind, to) => setStart({ p, kind, to })} publish={() => setPublish(p.code)} />)}</div>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'versions', label: 'Versions' }, { id: 'history', label: 'Update history' }, { id: 'schools', label: `Schools${older.length ? ` (${older.length} on older versions)` : ''}` }, { id: 'phones', label: 'Phones' }, { id: 'activity', label: 'Phone history' }, { id: 'builds', label: 'Builds' }]} />
    {tab === 'versions' && <Versions d={d} edit={(p, v) => setEdit({ p, v })}
      pause={(p, v) => ask({ title: `${v.settings?.paused ? 'Continue' : 'Pause'} ${p.name} ${v.version}?`, confirmLabel: v.settings?.paused ? 'Continue' : 'Pause', description: v.settings?.paused ? 'Phones are offered this version again.' : 'No other phone is offered this version until you continue. Phones that already run it keep it.', run: async (r) => { await version('settings', { product: p.code, target: v.id, paused: !v.settings?.paused }, r); toast(v.settings?.paused ? 'The rollout continues' : 'The rollout is paused'); await reload() } })}
      recall={(p, v) => ask({ title: `Take ${p.name} ${v.version} back?`, danger: true, confirmLabel: 'Take back', confirmText: v.version, description: `Phones that already run it go back to ${shown(p.live_version)} by themselves at a quiet moment. A bus phone waits for the end of its trip.`, run: async (r) => { await version('recall', { product: p.code, target: v.id }, r); toast(`${v.version} is taken back`); await reload() } })}
      start={(p, kind, to) => setStart({ p, kind, to })} withdraw={(p, v) => ask({ title: `Withdraw ${p.name} ${v.version}?`, danger: true, confirmLabel: 'Withdraw', confirmText: v.version, description: 'It stays in the history but can never be installed again. This cannot be undone.', run: async (r) => { await act('withdraw_version', { product: p.code, target: v.id }, r); toast(`${v.version} is withdrawn`); await reload() } })} />}
    {tab === 'history' && <HistoryTable d={d} open={open} />}
    {tab === 'schools' && <><PhoneKpis rows={d.installs.filter((i) => i.code !== 'acadamix_desktop')} /><Schools d={d} /></>}
    {tab === 'phones' && <PhoneList names={phoneApps} />}
    {tab === 'activity' && <PhoneActivity names={phoneApps} />}
    {tab === 'builds' && <Builds d={d} publish={setPublish} />}
    {start && <StartDialog {...start} onClose={() => setStart(null)} onDone={started} />}
    {edit?.v.settings && <SettingsDialog product={edit.p.code} version={edit.v.version} id={edit.v.id} live={edit.v.is_live} settings={edit.v.settings} onClose={() => setEdit(null)} onDone={async () => { toast('Settings saved'); await reload() }} />}
    {publish && <PublishDialog d={d} first={publish} onClose={() => setPublish(null)} onDone={async (name) => { toast(`${name} can be installed now`); await reload() }} />}
    {watched && <UpdateDetail id={watched} d={d} onClose={() => open(null)} />}{dialog}
  </div>
}

function ProductCard({ p, d, open, cancel, start, publish }: { p: Product; d: Data; open: (id: string) => void; cancel: (u: Update) => void; start: (kind: 'update' | 'rollback', to?: string) => void; publish: () => void }) {
  const Icon = ICON[p.code] ?? Smartphone, next = available(p), now = running(p), plan = planned(p), last = p.updates.find((u) => u.status === 'succeeded' || u.status === 'failed'), newest = latest(p) ?? p.versions.find((v) => v.is_live)
  const notes = next ?? p.versions.find((v) => v.is_live), mine = d.installs.filter((i) => i.code === p.code), total = mine.reduce((n, i) => n + i.total, 0), old = mine.reduce((n, i) => n + i.older, 0), blocked = next?.blockers[0]
  const waiting = p.builds.filter((b) => !b.used_by).length, part = isPartial(next?.settings) ? next!.settings! : null
  return <section className={`sw-card ${next ? 'has-update' : ''}`} aria-label={p.name}>
    <header><span className="sw-icon"><Icon size={22} aria-hidden /></span><div><h2>{p.name}</h2><span className="muted small">{p.kind === 'desktop' ? 'Windows app' : `Web app at ${p.live_path}`}</span></div>
      <Badge value={now ? 'pending' : next ? 'high' : 'active'} label={now ? 'Updating' : part ? (part.paused ? 'Rollout paused' : 'Rolling out') : next ? 'Update available' : !p.live_version ? 'Nothing published' : 'Up to date'} /></header>
    <div className="sw-versions"><div><span>Current installed version</span><VersionText v={p.live_version} /></div><ArrowRight size={18} aria-hidden /><div className={next ? 'is-new' : ''}><span>Latest available version</span><VersionText v={newest?.version ?? p.live_version} /></div></div>
    <dl className="sw-facts"><div><dt>Last updated</dt><dd>{p.last_updated ? fmtDate(p.last_updated, true) : 'Never'}</dd></div><div><dt>In use</dt><dd>{total ? <>{fmtNum(total)} {units(p.code)}{old > 0 && <span className="text-bad">, {fmtNum(old)} older</span>}</> : 'No reports yet'}</dd></div></dl>
    <div className="sw-notes"><h3>{next ? `What is new in ${next.version}` : notes ? `About ${notes.version}` : 'Release notes'}</h3>
      {notes ? <>{notes.summary && <p>{notes.summary}</p>}<Notes notes={notes.notes} max={3} /></> : <p className="muted">{p.kind === 'web' ? (p.live_version === 'original' && !p.versions.length ? 'This app still runs the version that comes with the Acadamix website. Publish its first own version to update it separately.' : 'No version is published.') : 'No Windows version is ready yet.'}</p>}</div>
    <div className="sw-progress">{now ? <><Progress u={now} /><button className="link small" onClick={() => open(now.id)}>Show each step</button></>
      : plan ? <div className="sw-line"><CalendarClock size={16} aria-hidden /><span>{plan.kind === 'update' ? 'Update' : 'Rollback'} to <strong>{shown(plan.to_version)}</strong> on {fmtDate(plan.scheduled_for, true)}</span>{d.can_manage && <button className="link small" onClick={() => cancel(plan)}>Cancel</button>}</div>
      : last ? <button className={`sw-line sw-last ${last.status}`} onClick={() => open(last.id)}>{last.status === 'succeeded' ? <CheckCircle2 size={16} aria-hidden /> : <XCircle size={16} aria-hidden />}<span>{last.status === 'succeeded' ? `${last.kind === 'update' ? 'Update' : 'Rollback'} to ${shown(last.to_version)} was successful` : `${last.kind === 'update' ? 'Update' : 'Rollback'} to ${shown(last.to_version)} failed${last.restored ? `, ${shown(last.from_version)} is still live` : ''}`}<small className="muted">{fmtAgo(last.finished_at)}</small></span></button>
      : <div className="sw-line muted"><CircleDashed size={16} aria-hidden /><span>No update has been made yet</span></div>}</div>
    {next?.settings && !now && <p className="sw-offer"><TypeBadge s={next.settings} /><span>{part ? `Offered to ${audienceText(part)}. Everyone else keeps ${shown(p.live_version)}.` : `For ${audienceText(next.settings)}`}</span></p>}
    {blocked && !now && <Note tone="warn">{next!.version} cannot be installed yet: {blocked}</Note>}
    <footer>
      <button className="btn btn-primary sw-main" disabled={!d.can_manage || !next || !!now || !!plan || !!blocked} onClick={() => start('update', next!.id)}>{now ? <Loader2 size={17} className="spin" aria-hidden /> : <CloudDownload size={17} aria-hidden />}{now ? 'UPDATING' : part ? 'RELEASE TO EVERYONE' : 'UPDATE NOW'}</button>
      <button className="btn" disabled={!d.can_manage || !earlier(p).length || !!now || !!plan} onClick={() => start('rollback')}><RotateCcw size={15} aria-hidden />Roll back</button>
      {!next && !now && d.can_manage && (p.kind === 'web' ? waiting > 0 && <button className="link small" onClick={publish}>{waiting === 1 ? '1 new build' : `${waiting} new builds`} can be published as a version</button> : <Link className="small" to="/website/versions">Add a Windows version</Link>)}
    </footer>
  </section>
}

const STEPS: [number, string][] = [[0, 'Check files'], [40, 'Switch'], [55, 'Check live app'], [100, 'Done']]
function Progress({ u }: { u: Update }) {
  const bad = u.status === 'restoring' || u.status === 'failed'
  return <div className={`sw-run ${bad ? 'bad' : ''} ${u.status === 'succeeded' ? 'good' : ''}`}>
    <div className="between"><strong aria-live="polite">{u.step || 'Waiting to start'}</strong><span className="sw-pct">{u.progress}%</span></div>
    <div className="sw-bar" role="progressbar" aria-valuenow={u.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Update to ${shown(u.to_version)}`}><i style={{ width: `${Math.max(u.progress, 3)}%` }} /></div>
    {!bad && <ol>{STEPS.map(([at, label], i) => { const done = u.progress >= (STEPS[i + 1]?.[0] ?? 100); return <li key={label} className={done ? 'done' : u.progress >= at ? 'on' : ''}>{done && <Check size={12} aria-hidden />}{label}</li> })}</ol>}
  </div>
}
function Notes({ notes, max = 99 }: { notes: Line[]; max?: number }) {
  if (!notes.length) return <p className="muted">No release notes were written.</p>
  return <ul>{notes.slice(0, max).map((n, i) => <li key={i}><b>{CATEGORIES.find(([c]) => c === n.category)?.[1] ?? 'Changed'}</b>{n.body}</li>)}{notes.length > max && <li className="muted">and {notes.length - max} more, see Versions</li>}</ul>
}

function StartDialog({ p, kind, to, onClose, onDone }: { p: Product; kind: 'update' | 'rollback'; to?: string; onClose: () => void; onDone: (u: Update) => Promise<void> }) {
  const back = kind === 'rollback', targets = back ? earlier(p) : p.versions.filter((v) => v.id === to)
  const [pick, setPick] = useState(back ? (to ?? targets[0]?.id ?? '') : to ?? ''), [later, setLater] = useState(false), [at, setAt] = useState(''), [withdraw, setWithdraw] = useState(false)
  const target = targets.find((t) => (t.id ?? '') === pick) ?? targets[0], others = 'The other two apps are not changed.', set = back ? undefined : p.versions.find((v) => v.id === target?.id)?.settings, everyone = isPartial(set), some = !everyone && !!set && (set.audience === 'selected' || set.rollout_percent < 100)
  if (!target) return null
  return <ActionDialog title={back ? `Roll back ${p.name}?` : everyone ? `Release ${target.version} to every school?` : `Update ${p.name}?`} danger={back} confirmText={target.version} confirmLabel={later ? 'Schedule' : back ? 'Roll back now' : 'Update now'} onClose={onClose}
    onConfirm={async (reason) => {
      if (later && !at) throw new Error('Choose a date and time.')
      await onDone(await act(kind, { product: p.code, ...(target.id ? { target: target.id } : {}), confirm: target.version, ...(everyone ? { everyone: true } : {}), ...(later ? { scheduled_for: `${at}:00+05:30` } : {}), ...(back && p.kind === 'web' && withdraw ? { withdraw: true } : {}) }, reason))
    }}>
    <div className="sw-versions"><div><span>Live now</span><VersionText v={p.live_version} /></div><ArrowRight size={18} aria-hidden /><div className="is-new"><span>{back ? 'Back to' : 'New version'}</span><VersionText v={target.version} /></div></div>
    {back && targets.length > 1 && <Field label="Go back to"><select value={pick} onChange={(e) => setPick(e.target.value)}>{targets.map((t) => <option key={t.version} value={t.id ?? ''}>{t.version === 'original' ? 'Original (comes with the Acadamix website)' : t.version}</option>)}</select></Field>}
    {set && !everyone && <KV items={[['Goes to', audienceText(set)], ['Update type', TYPE_NAMES[set.update_type]], ...(set.update_type === 'critical' ? [['Needed by', set.required_by ? fmtDate(set.required_by, true) : 'At once'] as [string, string]] : [])]} />}
    <p className="muted">{p.kind === 'web' ? (back ? `${p.code === 'bus_portal' ? 'Bus phones' : 'Phones'} that run a newer version go back by themselves at a quiet moment${p.code === 'bus_portal' ? ', never during a trip' : ''}. If the check of the live app fails, ${shown(p.live_version)} is put back automatically. ${others}`
      : `${some ? `Only these phones are offered it. Everyone else keeps ${shown(p.live_version)}.` : 'Phones show a notice with Update Now and Remind Me Later, and a new visitor gets this version at once.'}${p.code === 'bus_portal' ? ' A bus phone shows and does nothing during a trip.' : ''} If the check of the live app fails, it is taken back automatically. ${others}`)
      : back ? `Newer versions are withdrawn, and the website offers ${target.version} again. Computers that already installed a newer version keep it until somebody installs ${target.version} on them; the app tells them. ${others}`
      : `The website and installed apps offer this version to schools. Each computer asks before it installs. If the check of the download fails, the version is withdrawn automatically. ${others}`}</p>
    <div className="sw-when" role="radiogroup" aria-label="When"><label className="check"><input type="radio" name="when" checked={!later} onChange={() => setLater(false)} /> Now</label><label className="check"><input type="radio" name="when" checked={later} onChange={() => setLater(true)} /> At a set time</label></div>
    {later && <Field label="Date and time (India)" hint="It starts by itself within a minute of this time."><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>}
    {back && p.kind === 'web' && p.live_version !== 'original' && <label className="check"><input type="checkbox" checked={withdraw} onChange={(e) => setWithdraw(e.target.checked)} /> Also withdraw {p.live_version}, so that it can never be installed again</label>}
  </ActionDialog>
}

function PublishDialog({ d, first, onClose, onDone }: { d: Data; first: string; onClose: () => void; onDone: (name: string) => Promise<void> }) {
  const [code, setCode] = useState(first), p = d.products.find((x) => x.code === code)!, [build, setBuild] = useState('')
  const suggest = (x: Product) => { const v = x.versions[0]?.version; if (!v) return '1.0.0'; const [a, b, c] = v.split('.').map(Number); return `${a}.${b}.${c + 1}` }
  const [form, setForm] = useState(emptyForm), [checked, setChecked] = useState(false), [wrong, setWrong] = useState('')
  const [version_, setVersion] = useState(() => suggest(p)), [summary, setSummary] = useState(''), [notes, setNotes] = useState<Line[]>([{ category: 'features', body: '' }]), chosen = p.builds.find((b) => b.id === build) ?? p.builds[0]
  const set = (i: number, n: Partial<Line>) => setNotes(notes.map((x, j) => (j === i ? { ...x, ...n } : x)))
  const choose = <Field label="App"><select value={code} onChange={(e) => { setCode(e.target.value); setBuild(''); const x = d.products.find((y) => y.code === e.target.value)!; setVersion(suggest(x)) }}>{d.products.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
  if (p.kind === 'desktop' || !chosen) return <Modal title="Publish new version" onClose={onClose}><div className="stack">{choose}
    {p.kind === 'desktop' ? <Note>A Windows version needs a signed installer. Add it under <Link to="/website/versions">Website & Application Releases</Link>, upload the installer and move it to Testing. It then appears here with its UPDATE NOW button.</Note>
      : <Empty title="No finished build yet">A build is made by itself when a change to this app is merged into the main branch on GitHub. It then appears here.</Empty>}</div></Modal>
  const lines = notes.filter((n) => n.body.trim())
  const review = () => {
    const v = version_.split('.').map(Number), top = p.versions[0]?.version.split('.').map(Number)
    setWrong(!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version_) ? 'Write the version number as three numbers, like 1.2.0.' : top && (v[0] - top[0] || v[1] - top[1] || v[2] - top[2]) <= 0 ? `The version number must be higher than ${p.versions[0].version}.`
      : problemIn(form) ?? (!summary.trim() ? 'Write a short description.' : !lines.length ? 'Write at least one release note. Users see it under What\'s New.' : (setChecked(true), '')))
  }
  if (checked) return <ActionDialog title="Check and publish" description="This makes a version that can be installed. Schools keep the current one until you press UPDATE NOW." confirmLabel="Publish version" confirmText={version_} onClose={onClose}
    onConfirm={async (reason) => { await act('publish_version', { product: code, build_id: chosen.id, version: version_, summary, notes: lines, ...paramsOf(form) }, reason); await onDone(`${p.name} ${version_}`) }}>
    <div className="sw-review"><KV items={[['App', p.name], ['Version', `${version_} (now ${shown(p.live_version)})`], ['Build', `${chosen.commit_message.slice(0, 70) || chosen.build}, ${fmtBytes(chosen.size)}, every file checked`], ['Update type', TYPE_NAMES[form.type]], ['Deadline', deadlineText(form)], ['Goes to', audienceText({ audience: form.audience, schools: form.schools, rollout_percent: form.percent })]]} /></div>
    <div className="sw-preview"><span className="muted small">What users see</span><b>{form.title}</b><p>{summary}</p><div className="sw-notes"><Notes notes={lines} /></div></div>
    <button type="button" className="link small" onClick={() => setChecked(false)}>Change something</button></ActionDialog>
  return <Modal title="Publish new version" onClose={onClose}><div className="stack">
    {choose}
    <Field label="Build" hint={<>Built and tried in a browser by GitHub. <a href={chosen.run_url} target="_blank" rel="noreferrer">Open the build record</a></>}><select value={chosen.id} onChange={(e) => setBuild(e.target.value)}>{p.builds.map((b) => <option key={b.id} value={b.id}>{fmtDate(b.created_at, true)}: {b.commit_message.slice(0, 70) || b.build}{b.used_by ? ` (is ${b.used_by})` : ''}</option>)}</select></Field>
    <Field label="Version number" hint={p.versions[0] ? `Higher than ${p.versions[0].version}. A number is used once.` : 'Three numbers, like 1.0.0. A number is used once.'}><input value={version_} onChange={(e) => setVersion(e.target.value.trim())} /></Field>
    <SettingsFields form={form} set={(x) => setForm({ ...form, ...x })} />
    <Field label="Update description"><textarea rows={2} maxLength={600} value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
    <h4>Release notes</h4>
    {notes.map((n, i) => <div className="note-row sw-note-row" key={i}><select aria-label="Category" value={n.category} onChange={(e) => set(i, { category: e.target.value })}>{CATEGORIES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
      <textarea aria-label="Release note" rows={2} maxLength={600} value={n.body} onChange={(e) => set(i, { body: e.target.value })} /><button type="button" className="icon-btn" aria-label="Remove note" disabled={notes.length === 1} onClick={() => setNotes(notes.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div>)}
    <button type="button" className="btn btn-sm" onClick={() => setNotes([...notes, { category: notes[notes.length - 1].category, body: '' }])}><Plus size={14} />Add a note</button>
    {wrong && <div className="alert alert-error" role="alert">{wrong}</div>}
    <div className="row-end"><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={review}>Review</button></div>
  </div></Modal>
}

function Versions({ d, start, withdraw, edit, pause, recall }: { d: Data; edit: (p: Product, v: Version) => void; pause: (p: Product, v: Version) => void; recall: (p: Product, v: Version) => void; start: (p: Product, kind: 'update' | 'rollback', to: string) => void; withdraw: (p: Product, v: Version) => void }) {
  const [code, setCode] = useState(d.products[1]?.code ?? d.products[0].code), p = d.products.find((x) => x.code === code)!, idle = !running(p) && !planned(p), at = p.versions.findIndex((v) => v.is_live), back = new Set(earlier(p).map((v) => v.id))
  return <Card title="Version history" subtitle="Each app has its own versions. A published version never changes." actions={<ProductPick d={d} value={code} onChange={setCode} />}>
    {!p.versions.length ? <Empty title="No versions yet">{p.kind === 'web' ? 'Publish the first version from a finished build.' : 'Windows versions are added under Website & Application Releases.'}</Empty> : <ol className="sw-history">{p.versions.map((v, i) => <li key={v.id} className={v.is_live ? 'live' : v.withdrawn ? 'off' : ''}>
      <div className="between"><div className="chips"><strong>{v.version}</strong>{v.is_live ? <Badge value="active" label="Live" /> : v.withdrawn ? <Badge value="disabled" label="Withdrawn" /> : isPartial(v.settings) ? <Badge value="pending" label={v.settings!.paused ? 'Rollout paused' : 'Rolling out'} /> : v.was_live ? <Badge value="unknown" label="Used before" /> : <Badge value="new" label="Not installed yet" />}{v.channel && v.channel !== 'stable' && <span className="chip chip-warn">{v.channel}</span>}</div>
        {d.can_manage && !v.withdrawn && (!v.is_live || v.settings) && <div className="row-gap">
          {v.settings && <button className="btn btn-sm" disabled={!idle} onClick={() => edit(p, v)}><SlidersHorizontal size={14} aria-hidden />Settings</button>}
          {!v.is_live && <>
          {isPartial(v.settings) && (at < 0 || i < at) && <><button className="btn btn-sm" disabled={!idle} onClick={() => pause(p, v)}>{v.settings!.paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}{v.settings!.paused ? 'Continue' : 'Pause'}</button><button className="btn btn-sm" disabled={!idle} onClick={() => recall(p, v)}><Undo2 size={14} aria-hidden />Take back</button></>}
          {(at < 0 || i < at) && !v.blockers.length && <button className="btn btn-sm" disabled={!idle} onClick={() => start(p, 'update', v.id)}><Rocket size={14} aria-hidden />{isPartial(v.settings) ? 'Release to everyone' : 'Install'}</button>}
          {back.has(v.id) && <button className="btn btn-sm" disabled={!idle} onClick={() => start(p, 'rollback', v.id)}><RotateCcw size={14} aria-hidden />Roll back to this</button>}
          {p.kind === 'web' ? <button className="btn btn-sm btn-danger-outline" onClick={() => withdraw(p, v)}>Withdraw</button> : <Link className="btn btn-sm" to={`/website/versions/${v.id}`}>Open</Link>}</>}</div>}</div>
      {v.settings && <p className="sw-offer"><TypeBadge s={v.settings} />{v.settings.title && <b>{v.settings.title}</b>}<span>{isPartial(v.settings) ? `${v.settings.paused ? 'Paused at' : 'Offered to'} ${audienceText(v.settings)}` : !v.settings.released_at && !v.withdrawn ? `For ${audienceText(v.settings)}` : ''}{v.settings.update_type === 'critical' && ` Needed ${v.settings.required_by ? `by ${fmtDate(v.settings.required_by, true)}` : 'at once'}`}</span></p>}
      <p className="muted small">{v.published_at ? `Published ${fmtDate(v.published_at, true)}${v.published_by ? ` by ${v.published_by}` : ''}` : 'Not published yet'}{v.size ? `, ${fmtBytes(v.size)}` : ''}{v.run_url && <>, <a href={v.run_url} target="_blank" rel="noreferrer">build {v.build}</a></>}</p>
      {v.summary && <p>{v.summary}</p>}<div className="sw-notes"><Notes notes={v.notes} /></div>{v.blockers.length > 0 && !v.withdrawn && !v.is_live && <Note tone="warn">{v.blockers.join(' ')}</Note>}</li>)}</ol>}
  </Card>
}
const ProductPick = ({ d, value, onChange, all }: { d: Data; value: string; onChange: (v: string) => void; all?: boolean }) => <select aria-label="App" value={value} onChange={(e) => onChange(e.target.value)}>{all && <option value="">All apps</option>}{d.products.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
const nameOf = (d: Data, code: string) => d.products.find((p) => p.code === code)?.name ?? code

function HistoryTable({ d, open }: { d: Data; open: (id: string) => void }) {
  const [code, setCode] = useState(''), rows = d.products.flatMap((p) => p.updates.map((u) => ({ ...u, app: p.name }))).filter((u) => !code || u.product_code === code).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  return <Card title="Update history" subtitle="Every update and rollback, with who started it and why." actions={<ProductPick d={d} value={code} onChange={setCode} all />}><DataTable rows={rows} searchKeys={['app', 'to_version', 'from_version', 'requested_email', 'reason']} exportName="software-updates" onRow={(u) => open(u.id)} empty="No update has been made yet." columns={[
    { key: 'app', label: 'App', render: (u) => <button className="link" onClick={(e) => { e.stopPropagation(); open(u.id) }}>{u.app}</button> },
    { key: 'to_version', label: 'Change', render: (u) => <span className="nowrap">{shown(u.from_version)} → <strong>{shown(u.to_version)}</strong>{u.partial && <> <span className="chip">Some phones</span></>}{u.kind === 'rollback' && <> <span className="chip chip-warn">Rollback</span></>}</span> },
    { key: 'status', label: 'Result', render: (u) => <><StatusBadge u={u} />{u.error && <div className="small muted">{u.error}</div>}</> },
    { key: 'created_at', label: 'When', render: (u) => (u.status === 'scheduled' ? `Planned for ${fmtDate(u.scheduled_for, true)}` : fmtDate(u.finished_at ?? u.created_at, true)) },
    { key: 'requested_email', label: 'Started by', render: (u) => <>{u.requested_email}<div className="small muted">{u.reason}</div></> }]} /></Card>
}

function Schools({ d }: { d: Data }) {
  const [code, setCode] = useState(''), [all, setAll] = useState(true), rows = d.installs.filter((i) => (!code || i.code === code) && (all || i.older > 0)).map((i) => ({ ...i, app: nameOf(d, i.code) }))
  return <Card title="Versions by school" subtitle="Reported by the apps themselves in the last 60 days. RADX sees numbers for each school, never the people." actions={<><label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show every school</label><ProductPick d={d} value={code} onChange={setCode} all /></>}>
    <DataTable rows={rows} searchKeys={['school_name', 'school_id', 'app']} exportName="software-versions-in-use" empty={d.installs.length ? 'Every phone and computer that has reported runs the live version.' : 'No phone or computer has reported its version yet. Reports begin after the first update of each app.'} columns={[
      { key: 'school_name', label: 'School', render: (i) => <><Link to={`/p/acadamix/schools/${encodeURIComponent(i.school_id)}`}>{i.school_name}</Link><div className="small muted">{i.school_id}</div></> }, { key: 'app', label: 'App' },
      { key: 'older', label: 'Need the update', align: 'right', render: (i) => <strong className={i.older ? 'text-bad' : ''}>{fmtNum(i.older)}</strong> }, { key: 'current', label: 'Up to date', align: 'right', render: (i) => fmtNum(i.current) },
      { key: 'later', label: 'Postponed', align: 'right', render: (i) => fmtNum(i.later) }, { key: 'failed', label: 'Failed', align: 'right', render: (i) => <span className={i.failed ? 'text-bad' : ''}>{fmtNum(i.failed)}</span> },
      { key: 'unknown', label: 'Not reported', align: 'right', render: (i) => fmtNum(i.unknown) },
      { key: 'versions', label: 'Versions in use', render: (i) => <div className="chips">{i.versions.map((v) => <span key={v.version} className="chip">{shown(v.version)}: {fmtNum(v.count)}</span>)}</div> }, { key: 'last_seen', label: 'Last seen', render: (i) => fmtAgo(i.last_seen) }]} /></Card>
}

function Builds({ d, publish }: { d: Data; publish: (code: string) => void }) {
  const rows = d.products.flatMap((p) => p.builds.map((b) => ({ ...b, app: p.name, code: p.code }))).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  return <Card title="Finished builds" subtitle="Made by GitHub from the main branch, tried in a browser and stored unchanged. A build reaches schools only after you publish it as a version and update."><DataTable rows={rows} searchKeys={['app', 'commit_message', 'build']} empty="No build has arrived yet. The first one is made when a change to the Parent Portal or the Bus Portal is merged." columns={[
    { key: 'app', label: 'App' }, { key: 'commit_message', label: 'Change', render: (b) => <>{b.commit_message || 'No description'}<div className="small"><a href={b.run_url} target="_blank" rel="noreferrer">{b.build}</a></div></> },
    { key: 'created_at', label: 'Built', render: (b) => fmtDate(b.created_at, true) }, { key: 'size', label: 'Size', render: (b) => fmtBytes(b.size) },
    { key: 'used_by', label: 'Version', render: (b) => (b.used_by ? <strong>{b.used_by}</strong> : d.can_manage ? <button className="btn btn-sm" onClick={() => publish(b.code)}>Publish</button> : 'Not published') }]} /></Card>
}

function UpdateDetail({ id, d, onClose }: { id: string; d: Data; onClose: () => void }) {
  const q = useApi<Logged>('software.update', { p_id: id }), u = q.data, live = !u || RUNNING.includes(u.status), { reload } = q
  useEffect(() => { if (!live) return; const t = setInterval(() => void reload(), 2000); return () => clearInterval(t) }, [live, reload])
  return <Modal title={u ? `${nameOf(d, u.product_code)}: ${u.kind === 'update' ? 'update' : 'rollback'} to ${shown(u.to_version)}` : 'Update'} onClose={onClose} wide>{!u ? (q.error ? <ErrorState error={q.error} retry={reload} /> : <Loading />) : <div className="stack">
    <div className="chips"><StatusBadge u={u} />{u.partial && <span className="chip">Offered to some phones, {shown(u.from_version)} stays live</span>}{u.restored === true && <span className="chip">{shown(u.from_version)} was put back and checked</span>}{u.restored === false && <span className="chip chip-warn">Please check the live app now</span>}</div>
    {u.status !== 'scheduled' && u.status !== 'cancelled' && <Progress u={u} />}
    {u.error && <div className="alert alert-error" role="alert">{u.error}</div>}
    <KV items={[['From', shown(u.from_version)], ['To', shown(u.to_version)], ['Started by', u.requested_email], ['Reason', u.reason], ...(u.scheduled_for ? [['Planned for', fmtDate(u.scheduled_for, true)] as [string, string]] : []), ['Switched', u.switched_at ? fmtDate(u.switched_at, true) : 'Not switched'], ['Live app checked', u.verified_at ? fmtDate(u.verified_at, true) : 'Not confirmed']]} />
    <h4><History size={14} aria-hidden /> What happened</h4>
    <ol className="sw-log">{u.logs.map((l, i) => <li key={i} className={l.level}><time>{new Date(l.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}</time><span>{l.message}</span></li>)}</ol>
  </div>}</Modal>
}
