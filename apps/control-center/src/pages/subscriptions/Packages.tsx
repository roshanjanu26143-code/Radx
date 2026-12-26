import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Archive, ArrowDown, ArrowLeft, ArrowUp, Copy, Pencil, Plus, Search, Star } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { useApi } from '../../lib/useApi'
import { fmtDate, fmtNum } from '../../lib/format'
import { Badge, Card, DataTable, Empty, ErrorState, Modal, Note, PageHeader, Tabs, PageLoading } from '../../components/ui'
import { ENFORCEMENT, endOfDay, Field, fmtLimit, GB, INTERVALS, intervalLabel, isoDay, money, MoneyInput, planAction, SubBadge, toast, useAsk } from './shared'

const priceLine = (v: any) => { const on = (v?.prices ?? []).filter((p: any) => p.is_enabled); return on.length ? on.map((p: any) => `${money(p.amount_paise)} ${intervalLabel(p.billing_interval).toLowerCase()}`).join(' · ') : 'No prices set' }

// ------------------------------------------------------------------ Package Management
export function PackageList() {
  const { can } = useAuth(); const manage = can('subscriptions.manage'); const nav = useNavigate()
  const { data: d, error, loading, reload } = useApi<any>('subscriptions.catalog')
  const [q, setQ] = useState(''); const [state, setState] = useState('all'); const [creating, setCreating] = useState<null | { from?: any }>(null); const [compare, setCompare] = useState(false)
  const [ask, dialog] = useAsk()
  const rows = (d?.plans ?? []).filter((p: any) => (state === 'all' ? p.state !== 'archived' : p.state === state) && `${p.code} ${(p.draft ?? p.current)?.name}`.toLowerCase().includes(q.toLowerCase()))
  const act = (p: any, action: string, title: string, description: string, label: string, danger = false) => ask({ title, description, confirmLabel: label, danger, run: async (r) => { await planAction(action, { code: p.code }, r); reload() } })
  const move = (p: any, dir: number) => { const codes = d.plans.map((x: any) => x.code); const i = codes.indexOf(p.code), j = i + dir; if (j < 0 || j >= codes.length) return; [codes[i], codes[j]] = [codes[j], codes[i]]
    planAction('reorder', { codes }, 'Changed the order of packages').then(reload, (e) => toast(e.message)) }
  return <>
    <PageHeader title="Package management" description="Plans schools can buy. Editing creates a new version; schools keep the version they agreed to."
      actions={<><button className="btn" onClick={() => setCompare(true)} disabled={!d}>Compare</button>{manage && <button className="btn btn-primary" onClick={() => setCreating({})}><Plus size={15} />Create package</button>}</>} />
    {!manage && <Note>Your role can view packages. Only roles with “Manage subscriptions” can change them.</Note>}
    <div className="filters"><div className="search"><Search size={15} /><input placeholder="Search packages" aria-label="Search packages" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)}><option value="all">All except archived</option>{['published', 'scheduled', 'draft', 'ended', 'archived'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select></div>
    <ErrorState error={error} retry={reload} />
    {loading && !d ? <PageLoading /> : d && (rows.length ? <div className="plan-grid">{rows.map((p: any) => { const v = p.current ?? p.draft; return <article key={p.code} className={`plan-card ${p.is_recommended ? 'recommended' : ''}`}>
      <header><div><h2>{v?.name}</h2><span className="tag">{p.code}</span></div><SubBadge value={p.state} /></header>
      <p className="muted small">{v?.description || 'No description'}</p>
      <strong className="plan-price">{p.category === 'trial' ? `${v?.trial_days ?? '—'} day free trial` : priceLine(v)}</strong>
      <div className="chips">{p.is_recommended && <span className="chip"><Star size={11} />Recommended</span>}{p.category !== 'standard' && <span className="chip">{p.category}</span>}{p.visibility === 'hidden' && <span className="chip">Hidden</span>}{!p.is_active && <span className="chip">Not for sale</span>}{p.draft && p.current && <span className="chip chip-warn">Unpublished changes</span>}</div>
      <p className="small muted">{fmtNum(p.schools)} school{p.schools === 1 ? '' : 's'} · version {p.current?.version_no ?? 'not published'}</p>
      <footer><Link className="btn btn-sm" to={`/p/acadamix/subscriptions/packages/${p.code}`}><Pencil size={13} />{manage ? 'Edit' : 'View'}</Link>
        {manage && <><button className="btn btn-sm" onClick={() => setCreating({ from: p })}><Copy size={13} />Duplicate</button>
          {p.status === 'published' ? <button className="btn btn-sm" onClick={() => act(p, 'unpublish', `Unpublish ${v.name}?`, 'New schools can no longer buy it. Schools already on it keep it.', 'Unpublish')}>Unpublish</button>
            : p.status === 'archived' ? <button className="btn btn-sm" onClick={() => act(p, 'restore', `Restore ${v.name}?`, 'It returns as a draft and stays off sale until you publish it.', 'Restore')}>Restore</button>
            : <button className="btn btn-sm" onClick={() => act(p, 'archive', `Archive ${v.name}?`, `${p.schools} school(s) on this package keep it. It is hidden from this list.`, 'Archive', true)}><Archive size={13} />Archive</button>}
          <span className="spacer" /><span className="nowrap"><button className="icon-btn" aria-label={`Move ${v.name} earlier`} onClick={() => move(p, -1)}><ArrowUp size={14} /></button><button className="icon-btn" aria-label={`Move ${v.name} later`} onClick={() => move(p, 1)}><ArrowDown size={14} /></button></span></>}</footer>
    </article> })}</div> : <Empty title="No packages match">Change the search or filter.</Empty>)}
    {creating && <CreateDialog from={creating.from} onClose={() => setCreating(null)} onDone={(code) => nav(`/p/acadamix/subscriptions/packages/${code}`)} />}
    {compare && d && <CompareDialog d={d} onClose={() => setCompare(false)} />}
    {dialog}
  </>
}
function CreateDialog({ from, onClose, onDone }: { from?: any; onClose: () => void; onDone: (code: string) => void }) {
  const base = from && (from.draft ?? from.current)
  const [f, setF] = useState({ name: from ? `${base.name} copy` : '', code: '', category: 'standard' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const code = f.code || f.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^[^A-Z]+|_+$/g, '').slice(0, 30)
  const go = async () => { if (f.name.trim().length < 2) return setErr('Enter a package name.'); setBusy(true); setErr('')
    try { const r: any = await planAction(from ? 'duplicate' : 'create', { ...(from ? { code: from.code } : { category: f.category }), new_code: code, name: f.name.trim() }, from ? `Duplicated from ${from.code}` : 'Created a new package'); onDone(r.code) } catch (e) { setErr((e as Error).message); setBusy(false) } }
  return <Modal title={from ? `Duplicate ${base.name}` : 'Create package'} onClose={onClose}><div className="stack">
    <Field label="Package name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
    <Field label="Package code" hint="Used in records. It cannot be changed later."><input value={code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} /></Field>
    {!from && <Field label="Type"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="standard">Standard</option><option value="enterprise">Enterprise (priced with RADX)</option><option value="promotional">Promotional</option><option value="trial">Free trial</option></select></Field>}
    <Note>It is saved as a draft. Schools see it only after you set the details and publish.</Note>
    {err && <div className="alert alert-error" role="alert">{err}</div>}
    <div className="row-end"><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={go}>{busy ? 'Creating…' : 'Create draft'}</button></div></div></Modal>
}
function CompareDialog({ d, onClose }: { d: any; onClose: () => void }) {
  const plans = d.plans.filter((p: any) => p.status !== 'archived').map((p: any) => ({ code: p.code, v: p.current ?? p.draft }))
  return <Modal wide title="Compare packages" onClose={onClose}><div className="table-scroll compare"><table className="table"><thead><tr><th>Included</th>{plans.map((p: any) => <th key={p.code}>{p.v.name}</th>)}</tr></thead><tbody>
    {INTERVALS.map(([k, l]) => <tr key={k}><td>{l} price</td>{plans.map((p: any) => { const x = p.v.prices.find((y: any) => y.billing_interval === k && y.is_enabled); return <td key={p.code}>{x ? money(x.amount_paise) : '—'}</td> })}</tr>)}
    {d.limits.map((l: any) => <tr key={l.limit_key}><td>{l.name}</td>{plans.map((p: any) => <td key={p.code}>{l.limit_key in p.v.limits ? fmtLimit(l.unit, p.v.limits[l.limit_key], p.v.limits[l.limit_key] === null) : 'Not set'}</td>)}</tr>)}
    {d.modules.flatMap((m: any) => m.features.map((f: any) => <tr key={f.feature_key}><td>{f.name}<small className="muted block">{m.name}</small></td>{plans.map((p: any) => <td key={p.code}>{p.v.features[f.feature_key] ? 'Yes' : <span className="muted">No</span>}</td>)}</tr>))}
  </tbody></table></div></Modal>
}

// ------------------------------------------------------------------ Edit Package: details, pricing, features, limits, versions
const docOf = (v: any) => ({ name: v.name, description: v.description, icon: v.icon, labels: v.labels ?? [], highlights: v.highlights ?? [], currency: v.currency, gst_rate_bp: v.gst_rate_bp, trial_days: v.trial_days, trial_eligible: v.trial_eligible, renewal_allowed: v.renewal_allowed,
  prices: INTERVALS.map(([k], i) => { const p = v.prices.find((x: any) => x.billing_interval === k); return { billing_interval: k, months: p?.months ?? [1, 3, 6, 12, 24][i], is_enabled: p?.is_enabled ?? false, amount_paise: p?.amount_paise ?? null, discount_bp: p?.discount_bp ?? 0, promo_amount_paise: p?.promo_amount_paise ?? null, promo_starts_at: p?.promo_starts_at ?? null, promo_ends_at: p?.promo_ends_at ?? null } }),
  features: { ...v.features }, limits: { ...v.limits } })
type Doc = ReturnType<typeof docOf>

export function PackageEditor() {
  const { code = '' } = useParams(); const { can } = useAuth(); const manage = can('subscriptions.manage')
  const { data: d, error, loading, reload } = useApi<any>('subscriptions.catalog')
  const plan = d?.plans.find((p: any) => p.code === code)
  const [doc, setDoc] = useState<Doc | null>(null); const [saved, setSaved] = useState(''); const [tab, setTab] = useState('details'); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const [ask, dialog] = useAsk()
  useEffect(() => { if (plan) { const x = docOf(plan.draft ?? plan.current); setDoc(x); setSaved(JSON.stringify(x)) } }, [plan])
  const dirty = !!doc && JSON.stringify(doc) !== saved
  useEffect(() => { if (!dirty) return; const h = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h) }, [dirty])
  if (error) return <ErrorState error={error} retry={reload} />
  if (loading && !d) return <PageLoading />
  if (!plan || !doc) return <Empty title="Package not found"><Link to="/p/acadamix/subscriptions/packages">Back to packages</Link></Empty>
  const set = (p: Partial<Doc>) => setDoc({ ...doc, ...p })
  const payload = () => ({ ...doc, name: doc.name.trim(), labels: doc.labels.filter(Boolean), highlights: doc.highlights.filter(Boolean), prices: doc.prices.map((p) => (p.promo_amount_paise === null ? { ...p, promo_starts_at: null, promo_ends_at: null } : p)) })
  const problem = () => { if (doc.name.trim().length < 2) return 'Enter a package name.'
    for (const p of doc.prices) { if (p.is_enabled && p.amount_paise === null) return `Enter the ${intervalLabel(p.billing_interval).toLowerCase()} price or turn that period off.`
      if (p.promo_amount_paise !== null && (!p.promo_starts_at || !p.promo_ends_at || p.promo_ends_at <= p.promo_starts_at)) return `Set the start and end of the ${intervalLabel(p.billing_interval).toLowerCase()} promotion.` } return '' }
  const save = async () => { const e = problem(); setErr(e); if (e) return false; setBusy(true)
    try { await planAction('save_draft', { code, doc: payload() }, 'Edited the package draft'); setSaved(JSON.stringify(doc)); await reload(); toast('Draft saved. Nothing changes for schools until you publish it.'); return true } catch (x) { setErr((x as Error).message); return false } finally { setBusy(false) } }
  const changes = plan.current ? diff(docOf(plan.current), doc, d) : []
  const publish = async () => { if (dirty && !(await save())) return
    ask({ title: `Publish ${doc.name}`, confirmLabel: 'Publish', description: plan.current ? `${plan.schools} school(s) stay on the version they agreed to until you move them on this page. New purchases use this version.` : 'Schools will see this package and can buy it.',
      body: changes.length > 0 && <ul className="diff">{changes.slice(0, 14).map((c) => <li key={c}>{c}</li>)}{changes.length > 14 && <li>and {changes.length - 14} more</li>}</ul>,
      run: async (r) => { await planAction('publish', { code }, r); reload() } }) }
  const old = plan.versions.filter((v: any) => v.id !== plan.current_version_id && v.status !== 'draft').reduce((n: number, v: any) => n + v.schools, 0)
  return <>
    <Link to="/p/acadamix/subscriptions/packages" className="back"><ArrowLeft size={14} />Packages</Link>
    <PageHeader title={doc.name || code} description={`${code} · ${plan.current ? `version ${plan.current.version_no} is live` : 'never published'}${plan.draft ? `, version ${plan.draft.version_no} is a draft` : ''}`}
      actions={<><SubBadge value={plan.state} />{manage && <>
        {plan.draft && plan.current && <button className="btn" onClick={() => ask({ title: 'Discard the draft?', description: 'The unpublished changes are removed. The live version is not affected.', confirmLabel: 'Discard draft', danger: true, run: async (r) => { await planAction('discard_draft', { code }, r); reload() } })}>Discard draft</button>}
        <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : dirty ? 'Save draft' : 'Saved'}</button>
        <button className="btn btn-primary" disabled={busy || (!dirty && !plan.draft && plan.status === 'published')} onClick={publish}>Publish</button></>}</>} />
    {err && <div className="alert alert-error" role="alert">{err}</div>}
    {manage && old > 0 && plan.status === 'published' && <Note tone="warn">{old} school(s) are still on an older version and do not have the changes you published. <span className="row mt">
          <button className="btn btn-sm" onClick={() => ask({ title: 'Move schools at their next renewal', description: `${old} school(s) are told now, with at least ${d.settings.price_change_notice_days} days notice. The new price and features start at their next renewal.`, confirmLabel: 'Tell schools and schedule', run: async (r) => { await planAction('migrate', { code, mode: 'at_renewal' }, r); reload() } })}>Move at renewal</button>
          <button className="btn btn-sm" onClick={() => ask({ title: 'Apply new features and limits now', description: 'Features and limits change immediately for these schools. What they already paid does not change. Check first that no school loses something it was promised.', confirmLabel: 'Apply now', danger: true, confirmText: code, run: async (r) => { await planAction('migrate', { code, mode: 'now' }, r); reload() } })}>Apply features now</button></span></Note>}
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'details', label: 'Details' }, { id: 'pricing', label: 'Pricing' }, { id: 'features', label: 'Features' }, { id: 'limits', label: 'Limits' }, { id: 'versions', label: 'Versions' }]} />
    <fieldset className="plain" disabled={!manage || plan.status === 'archived'}>
      {tab === 'details' && <Details doc={doc} set={set} plan={plan} ask={ask} reload={reload} />}
      {tab === 'pricing' && <Pricing doc={doc} set={set} history={d.price_history.filter((h: any) => h.item_type === 'plan' && h.item_code === code)} />}
      {tab === 'features' && <Features doc={doc} set={set} modules={d.modules} />}
      {tab === 'limits' && <Limits doc={doc} set={set} limits={d.limits} />}
      {tab === 'versions' && <Card title="Versions" subtitle="Published versions never change. Schools move to a newer version only when you start it on this page.">
        <DataTable rows={plan.versions} columns={[{ key: 'version_no', label: 'Version' }, { key: 'status', label: 'State', render: (v: any) => <SubBadge value={v.status === 'published' ? 'published' : v.status === 'draft' ? 'draft' : 'superseded'} /> }, { key: 'name', label: 'Name' }, { key: 'published_at', label: 'Published', render: (v: any) => fmtDate(v.published_at, true) }, { key: 'schools', label: 'Schools', align: 'right' }]} /></Card>}
    </fieldset>
    {dialog}
  </>
}
function diff(a: Doc, b: Doc, d: any): string[] {
  const out: string[] = []
  if (a.name !== b.name) out.push(`Name: ${a.name} to ${b.name}`)
  b.prices.forEach((p, i) => { const o = a.prices[i]; const s = (x: any) => (x.is_enabled ? money(x.amount_paise) + (x.discount_bp ? ` less ${x.discount_bp / 100}%` : '') : 'off'); if (s(o) !== s(p)) out.push(`${intervalLabel(p.billing_interval)} price: ${s(o)} to ${s(p)}`) })
  for (const l of d.limits) { const x = a.limits[l.limit_key], y = b.limits[l.limit_key]; if (x !== y) out.push(`${l.name}: ${fmtLimit(l.unit, x, x === null)} to ${fmtLimit(l.unit, y, y === null)}`) }
  for (const m of d.modules) for (const f of m.features) if (!!a.features[f.feature_key] !== !!b.features[f.feature_key]) out.push(`${f.name}: ${b.features[f.feature_key] ? 'added' : 'removed'}`)
  return out
}
function Details({ doc, set, plan, ask, reload }: { doc: Doc; set: (p: Partial<Doc>) => void; plan: any; ask: (a: any) => void; reload: () => void }) {
  const [meta, setMeta] = useState({ category: plan.category, visibility: plan.visibility, is_recommended: plan.is_recommended, from: isoDay(plan.effective_from), until: isoDay(plan.effective_until) })
  const saveMeta = () => ask({ title: 'Save shop settings', description: 'These apply immediately, without publishing a new version.', confirmLabel: 'Save', run: async (r: string) => { await planAction('set_meta', { code: plan.code, category: meta.category, visibility: meta.visibility, is_recommended: meta.is_recommended, effective_from: meta.from ? `${meta.from}T00:00:00+05:30` : null, effective_until: endOfDay(meta.until) }, r); reload() } })
  return <div className="grid-2"><Card title="What schools see"><div className="stack">
    <Field label="Name"><input maxLength={80} value={doc.name} onChange={(e) => set({ name: e.target.value })} /></Field>
    <Field label="Description"><textarea rows={3} maxLength={400} value={doc.description} onChange={(e) => set({ description: e.target.value })} /></Field>
    <Field label="Highlights" hint="One per line, up to 12."><textarea rows={5} value={doc.highlights.join('\n')} onChange={(e) => set({ highlights: e.target.value.split('\n').slice(0, 12) })} /></Field>
    <Field label="Labels" hint="Separate with commas, for example Most chosen."><input value={doc.labels.join(',')} onChange={(e) => set({ labels: e.target.value.split(',').map((x) => x.trimStart()).slice(0, 6) })} /></Field>
    <Field label="Icon"><select value={doc.icon} onChange={(e) => set({ icon: e.target.value })}>{['package', 'sparkles', 'school', 'rocket', 'crown', 'building'].map((i) => <option key={i}>{i}</option>)}</select></Field>
    <label className="check"><input type="checkbox" checked={doc.renewal_allowed} onChange={(e) => set({ renewal_allowed: e.target.checked })} />Schools on this version can renew it</label></div></Card>
    <Card title="Shop settings" subtitle="Saved separately and applied immediately."><div className="stack">
      <Field label="Type"><select value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>{['trial', 'standard', 'enterprise', 'promotional'].map((c) => <option key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</option>)}</select></Field>
      <Field label="Visibility" hint="Hidden packages can only be bought by schools with an agreed price."><select value={meta.visibility} onChange={(e) => setMeta({ ...meta, visibility: e.target.value })}><option value="public">Shown to all schools</option><option value="hidden">Hidden</option></select></Field>
      <label className="check"><input type="checkbox" checked={meta.is_recommended} onChange={(e) => setMeta({ ...meta, is_recommended: e.target.checked })} />Mark as recommended</label>
      <div className="grid-2 tight"><Field label="On sale from"><input type="date" value={meta.from} onChange={(e) => setMeta({ ...meta, from: e.target.value })} /></Field><Field label="On sale until"><input type="date" value={meta.until} onChange={(e) => setMeta({ ...meta, until: e.target.value })} /></Field></div>
      <div className="row-end"><button className="btn" onClick={() => { const on = plan.is_active; ask({ title: on ? 'Pause sales?' : 'Resume sales?', description: on ? 'Schools cannot buy it until you resume. Schools on it are not affected.' : 'Schools can buy it again.', confirmLabel: on ? 'Pause sales' : 'Resume sales', run: async (r: string) => { await planAction(on ? 'deactivate' : 'activate', { code: plan.code }, r); reload() } }) }}>{plan.is_active ? 'Pause sales' : 'Resume sales'}</button><button className="btn btn-primary" onClick={saveMeta}>Save shop settings</button></div></div></Card></div>
}
function Pricing({ doc, set, history }: { doc: Doc; set: (p: Partial<Doc>) => void; history: any[] }) {
  const upd = (i: number, p: any) => set({ prices: doc.prices.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  const monthly = doc.prices[0].is_enabled ? doc.prices[0].amount_paise : null
  return <><Card title="Prices before GST" subtitle="Turn on only the billing periods you want to sell."><div className="price-rows">{doc.prices.map((p, i) => { const promo = p.promo_amount_paise !== null; const each = p.is_enabled && p.amount_paise ? (p.amount_paise * (10000 - p.discount_bp)) / 10000 / p.months : null
    return <div key={p.billing_interval} className={`price-row ${p.is_enabled ? '' : 'off'}`}>
      <label className="check"><input type="checkbox" checked={p.is_enabled} onChange={(e) => upd(i, { is_enabled: e.target.checked })} /><strong>{intervalLabel(p.billing_interval)}</strong></label>
      {p.is_enabled && <div className="price-fields">
        {p.billing_interval === 'custom' && <Field label="Months"><input type="number" min={1} max={60} value={p.months} onChange={(e) => upd(i, { months: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })} /></Field>}
        <Field label="Price"><MoneyInput label={`${intervalLabel(p.billing_interval)} price`} value={p.amount_paise} onChange={(v) => upd(i, { amount_paise: v })} /></Field>
        <Field label="Discount %"><input type="number" min={0} max={100} step="0.01" value={p.discount_bp / 100} onChange={(e) => upd(i, { discount_bp: Math.round(Math.max(0, Math.min(100, Number(e.target.value) || 0)) * 100) })} /></Field>
        <label className="check"><input type="checkbox" checked={promo} onChange={(e) => upd(i, e.target.checked ? { promo_amount_paise: p.amount_paise ?? 0 } : { promo_amount_paise: null, promo_starts_at: null, promo_ends_at: null })} />Promotion</label>
        {promo && <><Field label="Promotional price"><MoneyInput label="Promotional price" value={p.promo_amount_paise} onChange={(v) => upd(i, { promo_amount_paise: v ?? 0 })} /></Field><Field label="From"><input type="date" value={isoDay(p.promo_starts_at)} onChange={(e) => upd(i, { promo_starts_at: e.target.value ? `${e.target.value}T00:00:00+05:30` : null })} /></Field><Field label="Until"><input type="date" value={isoDay(p.promo_ends_at)} onChange={(e) => upd(i, { promo_ends_at: endOfDay(e.target.value) })} /></Field></>}
        <span className="muted small price-note">{each !== null && p.months > 1 && <>{money(Math.round(each))} a month{monthly && each < monthly ? `, ${Math.round((1 - each / monthly) * 100)}% less than monthly` : ''}</>}</span></div>}
    </div> })}</div>
    <Field label="GST rate %" hint="Charged only when GST is switched on in Trial and billing rules."><input type="number" min={0} max={100} step="0.01" style={{ maxWidth: 140 }} value={doc.gst_rate_bp / 100} onChange={(e) => set({ gst_rate_bp: Math.round(Math.max(0, Math.min(100, Number(e.target.value) || 0)) * 100) })} /></Field></Card>
    <Card title="Price history">{history.length ? <DataTable pageSize={10} rows={history} columns={[{ key: 'created_at', label: 'Date', render: (h) => fmtDate(h.created_at, true) }, { key: 'version_no', label: 'Version' }, { key: 'billing_interval', label: 'Period', render: (h) => intervalLabel(h.billing_interval) }, { key: 'old_amount_paise', label: 'From', render: (h) => money(h.old_amount_paise) }, { key: 'new_amount_paise', label: 'To', render: (h) => money(h.new_amount_paise) }, { key: 'admin', label: 'By' }, { key: 'reason', label: 'Reason' }]} /> : <Empty title="No price changes yet" />}</Card></>
}
function Features({ doc, set, modules }: { doc: Doc; set: (p: Partial<Doc>) => void; modules: any[] }) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => modules.map((m) => ({ ...m, features: m.features.filter((f: any) => `${f.name} ${f.description} ${m.name}`.toLowerCase().includes(q.toLowerCase())) })).filter((m) => m.features.length), [modules, q])
  const setMany = (keys: string[], on: boolean) => set({ features: { ...doc.features, ...Object.fromEntries(keys.map((k) => [k, on])) } })
  return <><div className="filters"><div className="search"><Search size={15} /><input placeholder="Search features" aria-label="Search features" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="chips">{Object.entries(ENFORCEMENT).map(([k, e]) => <span key={k} title={e.hint}><Badge value={e.tone} label={e.label} /></span>)}</div></div>
    <div className="feature-grid">{shown.map((m) => { const keys = m.features.map((f: any) => f.feature_key), on = keys.filter((k: string) => doc.features[k]).length
      return <section key={m.module_key} className="feature-module"><header><h3>{m.name}</h3><span className="muted small">{on} of {keys.length}</span><button type="button" className="btn btn-sm" onClick={() => setMany(keys, on < keys.length)}>{on < keys.length ? 'Select all' : 'Clear'}</button></header>
        {m.features.map((f: any) => <label key={f.feature_key} className="feature-row"><input type="checkbox" checked={!!doc.features[f.feature_key]} onChange={(e) => setMany([f.feature_key], e.target.checked)} /><span><strong>{f.name}</strong><small className="muted">{f.description}</small></span><span title={ENFORCEMENT[f.enforcement].hint} className="feature-kind">{ENFORCEMENT[f.enforcement].label}</span></label>)}</section> })}</div></>
}
function Limits({ doc, set, limits }: { doc: Doc; set: (p: Partial<Doc>) => void; limits: any[] }) {
  const upd = (k: string, v: number | null | undefined) => { const l: any = { ...doc.limits }; if (v === undefined) delete l[k]; else l[k] = v; set({ limits: l }) }
  return <Card title="Resource limits" subtitle="Every limit needs a number or Unlimited before the package can be published."><div className="limit-grid">{limits.map((l) => { const has = l.limit_key in doc.limits, v = doc.limits[l.limit_key], bytes = l.unit === 'bytes'
    return <div key={l.limit_key} className="limit-row"><div><strong>{l.name}</strong><small className="muted block">{l.description}</small>{l.enforcement === 'planned' && <Badge value="high" label="Not in the app yet" />}</div>
      <div className="row"><input type="number" min={0} aria-label={`${l.name}${bytes ? ' in GB' : ''}`} disabled={v === null} value={!has || v === null ? '' : bytes ? Number((v / GB).toFixed(3)) : v} placeholder={v === null ? 'Unlimited' : 'Not set'}
        onChange={(e) => upd(l.limit_key, e.target.value === '' ? undefined : Math.max(0, Math.round(Number(e.target.value) * (bytes ? GB : 1))))} />{bytes && <span className="muted">GB</span>}
        <label className="check"><input type="checkbox" checked={has && v === null} onChange={(e) => upd(l.limit_key, e.target.checked ? null : 0)} />Unlimited</label></div></div> })}</div>
    <Note>AI usage has a cost for every request, so set a number for AI instead of Unlimited.</Note>
    {doc.features['campus_safety.monitoring'] && <Note>AI video hours are counted for all cameras together. One camera watched day and night uses about 730 hours a month; when the hours are used up, AI detection stops until the next month.</Note>}</Card>
}
