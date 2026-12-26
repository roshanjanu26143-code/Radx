import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, Kpi, Loading } from '../components/ui'
import { api } from '../lib/api'
import { fmtAgo, fmtDate, fmtNum } from '../lib/format'
import { useApi } from '../lib/useApi'
import { Field } from './subscriptions/shared'

// Who gets a version of the Parent Portal or the Bus Portal, how strongly it is asked for, and what the phones did with it.
export type UpdateType = 'optional' | 'recommended' | 'critical'
export type Settings = { title: string; update_type: UpdateType; required_by: string | null; audience: 'all' | 'selected'; rollout_percent: number; paused: boolean; released_at: string | null; schools: string[] }
type School = { id: string; name: string }
export const TYPE_NAMES: Record<UpdateType, string> = { optional: 'Optional', recommended: 'Recommended', critical: 'Critical security' }
export const TypeBadge = ({ s }: { s: Settings }) => <Badge value={s.update_type === 'critical' ? 'failed' : s.update_type === 'recommended' ? 'new' : 'unknown'} label={TYPE_NAMES[s.update_type]} />
/** Released to some phones only. */
export const isPartial = (s?: Settings) => !!s?.released_at && (s.audience === 'selected' || s.rollout_percent < 100)
export const audienceText = (s: Pick<Settings, 'audience' | 'rollout_percent' | 'schools'>) => `${s.rollout_percent < 100 ? `${s.rollout_percent}% of the phones of ` : ''}${s.audience === 'all' ? 'all schools' : s.schools.length === 1 ? '1 school' : `${s.schools.length} schools`}`

/** What the form edits. by is the time in India as the browser's field writes it. */
export type Form = { title: string; type: UpdateType; at: 'now' | 'date'; by: string; audience: 'all' | 'selected'; schools: string[]; percent: number }
export const emptyForm: Form = { title: '', type: 'recommended', at: 'date', by: '', audience: 'all', schools: [], percent: 100 }
const localTime = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600e3).toISOString().slice(0, 16)
export const formOf = (s: Settings): Form => ({ title: s.title, type: s.update_type, at: s.required_by ? 'date' : 'now', by: s.required_by ? localTime(s.required_by) : '', audience: s.audience, schools: s.schools, percent: s.rollout_percent })
export function problemIn(f: Form, before?: Settings): string | null {
  if (!f.title.trim()) return 'Write a release title. Users see it first.'
  if (f.type === 'critical' && f.at === 'date') {
    if (!f.by) return 'Choose the deadline of the critical update.'
    const t = Date.parse(`${f.by}:00+05:30`), same = before?.required_by && localTime(before.required_by) === f.by
    if (!same && (t < Date.now() || t > Date.now() + 90 * 864e5)) return 'The deadline must be in the next 90 days.'
  }
  if (f.audience === 'selected' && !f.schools.length) return 'Choose at least one school.'
  return null
}
export const paramsOf = (f: Form, before?: Settings) => ({ title: f.title.trim(), update_type: f.type, audience: f.audience, rollout_percent: f.percent, ...(f.audience === 'selected' ? { schools: f.schools } : {}),
  ...(f.type === 'critical' ? { required_by: f.at === 'now' ? null : before?.required_by && localTime(before.required_by) === f.by ? before.required_by : `${f.by}:00+05:30` } : {}) })
export const deadlineText = (f: Form) => f.type !== 'critical' ? 'Users decide themselves' : f.at === 'now' ? 'Needed at once' : `Needed by ${fmtDate(`${f.by}:00+05:30`, true)}`

const TYPE_TEXT: [UpdateType, string][] = [['optional', 'A small notice. "Remind me later" waits 3 days.'], ['recommended', 'A notice every day until the phone is updated.'], ['critical', 'Marked as a security update, with a deadline after which the app needs it.']]
export function SettingsFields({ form, set, fixed }: { form: Form; set: (p: Partial<Form>) => void; fixed?: boolean }) {
  const q = useApi<School[]>(fixed ? null : 'software.schools'), [find, setFind] = useState(''), list = q.data ?? []
  return <>
    <Field label="Release title" hint="The headline of the notice on the phone."><input maxLength={120} value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
    <fieldset className="sw-types"><legend>Update type</legend>{TYPE_TEXT.map(([k, text]) => <label key={k} className={form.type === k ? 'on' : ''}><input type="radio" name="update-type" checked={form.type === k} onChange={() => set({ type: k })} /><span><b>{TYPE_NAMES[k]}</b><small>{text}</small></span></label>)}</fieldset>
    {form.type === 'critical' && <Field label="Needed by (India)" hint="Until then users can postpone it. A bus phone still never updates during a trip."><div className="sw-by"><select aria-label="When it is needed" value={form.at} onChange={(e) => set({ at: e.target.value as Form['at'] })}><option value="date">On a date</option><option value="now">At once</option></select>{form.at === 'date' && <input aria-label="Deadline" type="datetime-local" value={form.by} onChange={(e) => set({ by: e.target.value })} />}</div></Field>}
    {fixed ? <p className="muted">This version is live for every school. To take it away, roll back.</p> : <>
      <fieldset className="sw-who"><legend>Schools</legend><div className="sw-when"><label className="check"><input type="radio" name="audience" checked={form.audience === 'all'} onChange={() => set({ audience: 'all' })} /> All schools</label><label className="check"><input type="radio" name="audience" checked={form.audience === 'selected'} onChange={() => set({ audience: 'selected' })} /> Selected schools</label></div>
        {form.audience === 'selected' && (q.error ? <ErrorState error={q.error} retry={q.reload} /> : !q.data ? <Loading /> : <>
          {list.length > 8 && <div className="sw-find"><Search size={15} aria-hidden /><input aria-label="Find a school" placeholder="Find a school" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
          <div className="sw-schools">{list.filter((s) => `${s.name} ${s.id}`.toLowerCase().includes(find.trim().toLowerCase())).map((s) => <label key={s.id} className="check"><input type="checkbox" checked={form.schools.includes(s.id)} onChange={(e) => set({ schools: e.target.checked ? [...form.schools, s.id] : form.schools.filter((x) => x !== s.id) })} /> <span>{s.name}<small className="muted"> {s.id}</small></span></label>)}</div>
          <p className="muted small">{form.schools.length} of {list.length} chosen</p></>)}</fieldset>
      <Field label="Share of phones" hint="Start small and widen it later. A phone that has been offered the version keeps the offer."><select value={form.percent} onChange={(e) => set({ percent: Number(e.target.value) })}>{[...new Set([5, 10, 25, 50, 75, 100, form.percent])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 100 ? 'All phones' : `${n}% of the phones`}</option>)}</select></Field></>}
  </>
}

/** Changes how a published version is offered. The program itself never changes. */
export function SettingsDialog({ product, version, id, live, settings, onClose, onDone }: { product: string; version: string; id: string; live: boolean; settings: Settings; onClose: () => void; onDone: () => Promise<void> }) {
  const [form, setForm] = useState(() => formOf(settings))
  return <ActionDialog title={`Settings of version ${version}`} description="Phones follow the new settings the next time they ask, usually within a few minutes." confirmLabel="Save settings" onClose={onClose}
    onConfirm={async (reason) => {
      const wrong = problemIn(form, settings); if (wrong) throw new Error(wrong)
      const p: Record<string, unknown> = paramsOf(form, settings)
      if (live) { delete p.audience; delete p.schools; delete p.rollout_percent }
      await api('software.version', { p_action: 'settings', p_params: { product, target: id, ...p }, p_reason: reason }); await onDone()
    }}><SettingsFields form={form} set={(p) => setForm({ ...form, ...p })} fixed={live} /></ActionDialog>
}

type State = 'current' | 'waiting' | 'offered' | 'later' | 'started' | 'failed' | 'unknown'
type Phone = { id: string; label: string | null; product: string; school_id: string; school_name: string; version: string | null; platform: string | null; wants: string | null; state: State; error: string | null; state_at: string | null; last_seen: string | null }
type Phones = { total: number; rows: Phone[]; versions: string[]; platforms: string[]; schools: School[] }
const STATES: Record<State, [string, string]> = { current: ['active', 'On the latest version'], waiting: ['pending', 'Not opened since the release'], offered: ['new', 'Notice shown'], later: ['pending', 'Postponed'], started: ['pending', 'Downloading or installing'], failed: ['failed', 'Failed'], unknown: ['unknown', 'Not reported'] }
const PROBLEMS: Record<string, string> = { offline: 'Connection lost while loading', damaged: 'A file arrived damaged and was not used', gone: 'The update was not offered any more', start: 'The new version did not start; the earlier one was put back', page: 'The new version did not open; the earlier one stayed' }
const versionName = (v: string | null) => (!v || v === 'unknown' ? 'Not reported' : v === 'original' ? 'Original' : v)

/** Each phone with its state. A parent's phone is a short code: RADX sees no name and no number here. */
export function PhoneList({ names }: { names: Record<string, string> }) {
  const [f, setF] = useState({ product: '', school: '', version: '', platform: '', state: '' }), [page, setPage] = useState(0), q = useApi<Phones>('software.phones', { p_filter: f, p_page: page }), d = q.data, { reload } = q
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void reload() }, 20_000); return () => clearInterval(t) }, [reload])
  const pick = (k: keyof typeof f, label: string, options: [string, string][]) => <select aria-label={label} value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setPage(0) }}><option value="">{label}: all</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  return <Card title="Phones" subtitle="What each phone runs and where its update stands. Seen in the last 60 days. A parent's phone is shown only as a short code.">
    <div className="sw-filters">{pick('product', 'App', Object.entries(names))}{pick('school', 'School', (d?.schools ?? []).map((s) => [s.id, s.name]))}{pick('version', 'Version', (d?.versions ?? []).map((v) => [v, versionName(v)]))}{pick('platform', 'System', (d?.platforms ?? []).map((v) => [v, v]))}{pick('state', 'Status', [['older', 'Needs the update'], ...Object.entries(STATES).map(([k, [, l]]) => [k, l] as [string, string])])}</div>
    {!d ? (q.error ? <ErrorState error={q.error} retry={reload} /> : <Loading />) : !d.rows.length ? <Empty title="No phone matches">{Object.values(f).some(Boolean) ? 'Change the filters to see others.' : 'Phones appear here after they have opened one of the apps.'}</Empty> : <>
      <DataTable rows={d.rows} pageSize={50} columns={[
        { key: 'id', label: 'Phone', render: (p) => <><strong>{p.label ?? `Phone ${p.id}`}</strong><div className="small muted">{names[p.product]}</div></> }, { key: 'school_name', label: 'School' }, { key: 'version', label: 'Runs', render: (p) => <span className="nowrap">{versionName(p.version)}{p.wants && p.state !== 'current' && <> → <strong>{versionName(p.wants)}</strong></>}</span> },
        { key: 'platform', label: 'System', render: (p) => p.platform ?? 'Not reported' }, { key: 'state', label: 'Status', render: (p) => <><Badge value={STATES[p.state][0]} label={STATES[p.state][1]} />{p.error && <div className="small muted">{PROBLEMS[p.error] ?? p.error}</div>}</> },
        { key: 'last_seen', label: 'Last check', render: (p) => fmtAgo(p.last_seen) }]} />
      {d.total > 50 && <div className="row-end"><span className="muted small">{fmtNum(page * 50 + 1)} to {fmtNum(Math.min(page * 50 + 50, d.total))} of {fmtNum(d.total)}</span><button className="btn btn-sm" aria-label="Previous phones" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /></button><button className="btn btn-sm" aria-label="Next phones" disabled={page * 50 + 50 >= d.total} onClick={() => setPage(page + 1)}><ChevronRight size={14} /></button></div>}</>}
  </Card>
}

type Activity = { versions: { product: string; version: string; offered: number; started: number; updated: number; failed: number; last_at: string }[]; events: { at: string; product: string; phone: string; school_name: string; event: string; from: string; to: string; error: string | null }[] }
const EVENTS: Record<string, [string, string]> = { offered: ['new', 'Notice shown'], later: ['pending', 'Postponed'], started: ['pending', 'Update started'], updated: ['active', 'Updated'], failed: ['failed', 'Failed'] }
export function PhoneActivity({ names }: { names: Record<string, string> }) {
  const q = useApi<Activity>('software.activity'), d = q.data
  if (!d) return q.error ? <ErrorState error={q.error} retry={q.reload} /> : <Loading />
  return <div className="stack">
    <Card title="Result of each version" subtitle="Counted once for each phone. Updated means that the phone started the new version and reported it."><DataTable rows={d.versions} empty="No phone has been offered a version yet." columns={[{ key: 'product', label: 'App', render: (v) => names[v.product] }, { key: 'version', label: 'Version', render: (v) => <strong>{versionName(v.version)}</strong> },
      { key: 'offered', label: 'Notice shown', align: 'right' }, { key: 'started', label: 'Started', align: 'right' }, { key: 'updated', label: 'Updated', align: 'right' }, { key: 'failed', label: 'Failed', align: 'right', render: (v) => <span className={v.failed ? 'text-bad' : ''}>{fmtNum(v.failed)}</span> }, { key: 'last_at', label: 'Latest', render: (v) => fmtAgo(v.last_at) }]} /></Card>
    <Card title="Latest steps on phones"><DataTable rows={d.events} searchKeys={['school_name', 'phone', 'to']} exportName="software-phone-steps" empty="Nothing has happened yet." columns={[{ key: 'at', label: 'When', render: (e) => fmtDate(e.at, true) }, { key: 'phone', label: 'Phone', render: (e) => <>Phone {e.phone}<div className="small muted">{names[e.product]}</div></> }, { key: 'school_name', label: 'School' },
      { key: 'to', label: 'Change', render: (e) => <span className="nowrap">{versionName(e.from)} → {versionName(e.to)}</span> }, { key: 'event', label: 'Step', render: (e) => <><Badge value={EVENTS[e.event][0]} label={EVENTS[e.event][1]} />{e.error && <div className="small muted">{PROBLEMS[e.error] ?? e.error}</div>}</> }]} /></Card>
  </div>
}

export type Counts = { total: number; current: number; older: number; unknown: number; later: number; started: number; failed: number }
/** The numbers of the two phone apps together. */
export function PhoneKpis({ rows }: { rows: Counts[] }) {
  const sum = (k: keyof Counts) => rows.reduce((n, r) => n + (r[k] ?? 0), 0), failed = sum('failed')
  return <div className="kpis sw-kpis"><Kpi label="Phones in use" value={fmtNum(sum('total'))} hint={sum('unknown') ? `${fmtNum(sum('unknown'))} have not reported yet` : 'All have reported'} /><Kpi label="On the latest version" value={fmtNum(sum('current'))} tone="good" hint="For their school" />
    <Kpi label="Need the update" value={fmtNum(sum('older'))} tone={sum('older') ? 'warn' : undefined} hint={`${fmtNum(sum('later'))} postponed, ${fmtNum(sum('started'))} installing`} /><Kpi label="Failed" value={fmtNum(failed)} tone={failed ? 'bad' : undefined} hint={failed ? 'They keep the earlier version' : 'No failed update'} /></div>
}
