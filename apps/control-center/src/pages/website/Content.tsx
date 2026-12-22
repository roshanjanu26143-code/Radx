import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2 } from 'lucide-react'
import { Badge, Card, DataTable, Empty, ErrorState, Loading, Modal, Note, PageHeader } from '../../components/ui'
import { api } from '../../lib/api'
import { fmtBytes, fmtDate, title as titleCase } from '../../lib/format'
import { useApi } from '../../lib/useApi'
import { Field, toast, useAsk } from '../subscriptions/shared'
import { putFile } from './upload'

type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
type Obj = { [k: string]: Json }
type Page = { key: string; title: string; description: string; draft: Obj; published: Obj | null; published_at: string | null; revision: number; has_changes: boolean; revisions: { revision: number; published_at: string; by: string | null }[] }
type Site = { can_manage: boolean; is_owner: boolean; settings: Record<string, any>; pages: Page[]; products: Record<string, any>[]; media: { path: string; label: string; size: number; created_at: string }[]; media_base: string }

const act = (action: string, params: Record<string, unknown>, reason: string) => api('website.action', { p_action: action, p_params: params, p_reason: reason })
const PAGES: Record<string, [string, string]> = { home: ['Home', '/'], acadamix: ['RADX Acadamix', '/acadamix'], download: ['Download centre', '/download'], support: ['Support', '/support'], about: ['About RADX', '/about'], privacy: ['Privacy', '/privacy'] }
const LABELS: Record<string, string> = { image: 'Picture', image_alt: 'Picture description (for screen readers)', q: 'Question', a: 'Answer', faq: 'Questions and answers', lead: 'Introduction', body: 'Text', no_stable: 'When there is no Stable version', key: 'Code' }
const label = (k: string) => LABELS[k] ?? titleCase(k).replace(/ (\w)/g, (_, c) => ` ${c.toLowerCase()}`)
/** Shape of a new row in a list, by list name. Lists of plain text get an empty text. */
const EMPTY: Record<string, Json> = { capabilities: { title: '', text: '', image: null }, benefits: { title: '', text: '' }, installation: { title: '', text: '' }, requirements: { label: '', value: '' }, troubleshooting: { q: '', a: '' }, faq: { q: '', a: '' }, sections: { title: '', body: '' }, points: '' }
/** The database does not keep the order of fields, so the form shows them in the order of the page. */
const ORDER = ['title', 'q', 'label', 'lead', 'description', 'body', 'text', 'a', 'value', 'points', 'image', 'image_alt', 'hero', 'overview', 'explorer', 'capabilities', 'benefits', 'security', 'subscription', 'support', 'no_stable', 'verify', 'installation', 'requirements', 'troubleshooting', 'faq', 'contact', 'sections']
const rank = (k: string) => (ORDER.indexOf(k) + 1 || 99)
const useSite = () => useApi<Site>('website.get')
const State = ({ q }: { q: ReturnType<typeof useSite> }) => (q.error ? <ErrorState error={q.error} retry={q.reload} /> : <Loading />)
const ReadOnly = () => <Note>Your role can read the website content but not change it.</Note>

/** Warns before the browser leaves the page with unsaved work. */
function useUnsaved(dirty: boolean) { useEffect(() => { if (!dirty) return; const f = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f) }, [dirty]) }

// ---- Generic editor: the form follows the content, so a page can only keep the shape the website understands -------
function Edit({ name, value, onChange, site, reload }: { name: string; value: Json; onChange: (v: Json) => void; site: Site; reload: () => void }) {
  if (name === 'image') return <ImageField value={value as string | null} onChange={onChange} site={site} reload={reload} />
  if (Array.isArray(value)) {
    const set = (i: number, v: Json) => onChange(value.map((x, j) => (j === i ? v : x))); const move = (i: number, to: number) => { const c = [...value]; [c[i], c[to]] = [c[to], c[i]]; onChange(c) }
    return <fieldset className="edit-group"><legend>{label(name)}</legend>{value.map((v, i) => <div className="edit-item" key={i}><div className="edit-fields">{typeof v === 'object' && v ? <EditObject value={v as Obj} onChange={(x) => set(i, x)} site={site} reload={reload} /> : <input aria-label={`${label(name)} ${i + 1}`} value={String(v ?? '')} onChange={(e) => set(i, e.target.value)} />}</div>
      <div className="edit-tools"><button type="button" className="icon-btn" aria-label="Move up" disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></button><button type="button" className="icon-btn" aria-label="Move down" disabled={i === value.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></button><button type="button" className="icon-btn" aria-label="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div></div>)}
      <button type="button" className="btn btn-sm" onClick={() => onChange([...value, structuredClone(EMPTY[name] ?? '')])}><Plus size={14} />Add</button></fieldset>
  }
  if (value && typeof value === 'object') return <fieldset className="edit-group"><legend>{label(name)}</legend><EditObject value={value} onChange={onChange} site={site} reload={reload} /></fieldset>
  const long = ['body', 'lead', 'text', 'a', 'description', 'summary'].includes(name)
  return <Field label={label(name)}>{long ? <textarea rows={3} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} /> : <input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />}</Field>
}
function EditObject({ value, onChange, site, reload }: { value: Obj; onChange: (v: Obj) => void; site: Site; reload: () => void }) {
  return <div className="stack">{Object.entries(value).sort(([a], [b]) => rank(a) - rank(b)).map(([k, v]) => <Edit key={k} name={k} value={v} onChange={(x) => onChange({ ...value, [k]: x })} site={site} reload={reload} />)}</div>
}
function ImageField({ value, onChange, site, reload }: { value: string | null; onChange: (v: string | null) => void; site: Site; reload: () => void }) {
  const [open, setOpen] = useState(false)
  return <div className="field"><span>Picture</span><div className="chips">{value?.startsWith('https://') && <img className="media-thumb" src={value} alt="" />}<span className="small muted">{!value ? 'None' : value.startsWith('/') ? `${value.split('/').pop()} (came with the website)` : 'From the picture library'}</span>
    <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}><ImagePlus size={14} />Choose</button>{value && <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Remove</button>}</div>
    {open && <Library site={site} reload={reload} onClose={() => setOpen(false)} onPick={(u) => { onChange(u); setOpen(false) }} />}</div>
}
function Library({ site, reload, onClose, onPick }: { site: Site; reload: () => void; onClose: () => void; onPick: (url: string) => void }) {
  return <Modal title="Picture library" wide onClose={onClose}><div className="stack"><UploadImage onDone={(url) => { reload(); onPick(url) }} />{!site.media.length && <p className="muted">No pictures uploaded yet.</p>}
    <div className="media-grid">{site.media.map((m) => <button type="button" key={m.path} onClick={() => onPick(site.media_base + m.path)}><img src={site.media_base + m.path} alt={m.label} loading="lazy" /><small>{m.label}</small></button>)}</div></div></Modal>
}
function UploadImage({ onDone }: { onDone: (url: string) => void }) {
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const input = useRef<HTMLInputElement>(null)
  const go = async (f?: File) => {
    if (!f) return; setErr(''); if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) return setErr('Use a PNG, JPG or WebP picture.'); if (f.size > 5 * 1048576) return setErr('Use a picture smaller than 5 MB.')
    try { setBusy('Uploading…'); const t = await api<{ path: string; url: string }>('website.media_url', { mime_type: f.type }); await putFile(t.url, f, f.type, (p) => setBusy(`Uploading ${p}%`)); const s = await api<{ url: string }>('website.media_save', { path: t.path, label: f.name.replace(/\.\w+$/, '').slice(0, 120) }); toast('Picture added'); onDone(s.url) }
    catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed.') } finally { setBusy(''); if (input.current) input.current.value = '' }
  }
  return <div><Field label="Add a picture" hint={busy || 'PNG, JPG or WebP, up to 5 MB. Do not use pictures that show real students or their records.'}><input ref={input} type="file" accept="image/png,image/jpeg,image/webp" disabled={!!busy} onChange={(e) => go(e.target.files?.[0])} /></Field>{err && <div className="alert alert-error" role="alert">{err}</div>}</div>
}

// ---- Website Content -------------------------------------------------------------------------------------------------
export function Content() {
  const q = useSite(); const d = q.data; if (!d) return <State q={q} />
  return <><PageHeader title="Website Content" description="Texts and pictures of the public RADX website. Save a draft, then publish it." />{!d.can_manage && <ReadOnly />}
    <Card title="Pages"><DataTable rows={d.pages} columns={[{ key: 'key', label: 'Page', render: (p) => <Link to={`/website/content/${p.key}`}><strong>{PAGES[p.key]?.[0] ?? p.key}</strong></Link> }, { key: 'title', label: 'Title in search results' },
      { key: 'has_changes', label: 'State', render: (p) => <Badge value={!p.published ? 'disabled' : p.has_changes ? 'pending' : 'active'} label={!p.published ? 'Not published' : p.has_changes ? 'Unpublished changes' : 'Published'} /> }, { key: 'published_at', label: 'Published', render: (p) => fmtDate(p.published_at, true) }]} /></Card>
    <Card title="Picture library" subtitle="Screenshots and pictures you can use on any page.">{d.can_manage && <UploadImage onDone={() => q.reload()} />}<div className="media-grid">{d.media.map((m) => <figure key={m.path}><img src={d.media_base + m.path} alt={m.label} loading="lazy" /><small>{m.label}<br /><span className="muted">{fmtBytes(m.size)}</span></small></figure>)}</div></Card></>
}
export function PageEditor() {
  const { key } = useParams(); const q = useSite(); const page = q.data?.pages.find((p) => p.key === key)
  if (!q.data) return <State q={q} />
  if (!page) return <Empty title="Page not found"><Link to="/website/content">All pages</Link></Empty>
  return <PageForm key={page.key} page={page} site={q.data} reload={q.reload} />
}
function PageForm({ page, site, reload }: { page: Page; site: Site; reload: () => Promise<void> }) {
  const [f, setF] = useState({ title: page.title, description: page.description, draft: page.draft }); const [ask, dialog] = useAsk()
  const dirty = JSON.stringify(f) !== JSON.stringify({ title: page.title, description: page.description, draft: page.draft }); useUnsaved(dirty); const [name, path] = PAGES[page.key] ?? [page.key, '/']
  const save = () => ask({ title: 'Save the draft?', description: 'The public page does not change yet.', confirmLabel: 'Save draft', run: async (r) => { await act('page_save', { key: page.key, title: f.title, description: f.description, content: f.draft }, r); toast('Draft saved'); await reload() } })
  const publish = () => ask({ title: `Publish “${name}”?`, description: 'Visitors see the new version within about a minute.', confirmLabel: 'Publish', run: async (r) => { await act('page_publish', { key: page.key }, r); toast('Published'); await reload() } })
  const restore = (n: number) => ask({ title: `Load version ${n} into the draft?`, description: 'The current draft is replaced. The public page changes only after you publish.', confirmLabel: 'Load it', run: async (r) => { await act('page_restore', { key: page.key, revision: n }, r); toast('Loaded into the draft'); const s = await api<Site>('website.get'); const p = s.pages.find((x) => x.key === page.key)!; setF({ title: p.title, description: p.description, draft: p.draft }); await reload() } })
  return <><PageHeader title={name} description={`${site.settings.site_url ?? ''}${path}`} actions={site.can_manage && <><button className="btn" disabled={!dirty} onClick={save}>Save draft</button><button className="btn btn-primary" disabled={dirty || !page.has_changes} title={dirty ? 'Save the draft first' : undefined} onClick={publish}>Publish</button></>} />
    <div className="chips"><Link to="/website/content">All pages</Link><Badge value={!page.published ? 'disabled' : page.has_changes ? 'pending' : 'active'} label={!page.published ? 'Not published' : page.has_changes ? 'Draft differs from the public page' : 'Published'} />{dirty && <span className="chip chip-warn">Not saved</span>}</div>
    <fieldset className="plain" disabled={!site.can_manage}><Card title="Search result"><div className="stack"><Field label="Title" hint={`${f.title.length} characters. About 60 are shown.`}><input value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field><Field label="Description" hint={`${f.description.length} characters. About 155 are shown.`}><textarea rows={2} maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div></Card>
      <Card title="Content"><EditObject value={f.draft} onChange={(draft) => setF({ ...f, draft })} site={site} reload={reload} /></Card></fieldset>
    <Card title="Earlier versions"><DataTable rows={page.revisions} empty="Not published yet." columns={[{ key: 'revision', label: 'Version' }, { key: 'published_at', label: 'Published', render: (r) => fmtDate(r.published_at, true) }, { key: 'by', label: 'By' }, { key: 'x', label: '', align: 'right', render: (r) => site.can_manage && <button className="btn btn-sm" onClick={() => restore(r.revision)}>Load into draft</button> }]} /></Card>{dialog}</>
}

// ---- Product Management ---------------------------------------------------------------------------------------------
const STATUSES: [string, string][] = [['available', 'Available'], ['beta', 'Beta'], ['coming_soon', 'Coming soon']]
export function Product() {
  const q = useSite(); const [pick, setPick] = useState(''); const d = q.data; if (!d) return <State q={q} />
  const p = d.products.find((x) => x.slug === pick) ?? d.products[0]; if (!p) return <Empty title="No products" />
  return <>{d.products.length > 1 && <select aria-label="Product" value={p.slug} onChange={(e) => setPick(e.target.value)}>{d.products.map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}</select>}<ProductForm key={p.slug} p={p} site={d} reload={q.reload} /></>
}
function ProductForm({ p, site, reload }: { p: Record<string, any>; site: Site; reload: () => Promise<void> }) {
  const start = { name: p.name, tagline: p.tagline, summary: p.summary, is_public: p.is_public, features: p.features as Obj[] }; const [f, setF] = useState(start); const [open, setOpen] = useState(-1); const [ask, dialog] = useAsk(); const dirty = JSON.stringify(f) !== JSON.stringify(start); useUnsaved(dirty)
  const set = (i: number, x: Obj) => setF({ ...f, features: f.features.map((y, j) => (j === i ? { ...y, ...x } : y)) }); const move = (i: number, to: number) => { const c = [...f.features]; [c[i], c[to]] = [c[to], c[i]]; setF({ ...f, features: c }); setOpen(-1) }
  const save = () => ask({ title: `Save ${f.name}?`, description: 'The public website changes within about a minute.', confirmLabel: 'Save and show', run: async (r) => { await act('product', { slug: p.slug, ...f }, r); toast('Product saved'); await reload() } })
  return <><PageHeader title="Product Management" description="What the website says each product can do. Mark a feature Available only when schools can use it today." actions={site.can_manage && <button className="btn btn-primary" disabled={!dirty} onClick={save}>Save</button>} />{!site.can_manage && <ReadOnly />}
    <fieldset className="plain" disabled={!site.can_manage}><Card title={p.name}><div className="stack"><Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Tagline"><input value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field><Field label="Summary"><textarea rows={2} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={f.is_public} onChange={(e) => setF({ ...f, is_public: e.target.checked })} /> Show this product on the website</label></div></Card>
      <Card title="Features" actions={<button className="btn btn-sm" onClick={() => { setF({ ...f, features: [...f.features, { key: `feature-${Date.now().toString(36)}`, title: '', description: '', status: 'coming_soon', points: [], image: null }] }); setOpen(f.features.length) }}><Plus size={14} />Add</button>}>
        {f.features.map((x, i) => <div key={String(x.key)} className="edit-item"><div className="edit-fields"><div className="between"><button type="button" className="link" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>{String(x.title) || 'New feature'}</button><select aria-label={`Status of ${x.title}`} value={String(x.status)} onChange={(e) => set(i, { status: e.target.value })}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          {open === i && <EditObject value={Object.fromEntries(['title', 'description', 'points', 'image'].map((k) => [k, x[k] ?? (k === 'points' ? [] : k === 'image' ? null : '')]))} onChange={(v) => set(i, v)} site={site} reload={reload} />}</div>
          <div className="edit-tools"><button type="button" className="icon-btn" aria-label="Move up" disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></button><button type="button" className="icon-btn" aria-label="Move down" disabled={i === f.features.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></button><button type="button" className="icon-btn" aria-label="Remove" onClick={() => setF({ ...f, features: f.features.filter((_, j) => j !== i) })}><Trash2 size={15} /></button></div></div>)}</Card></fieldset>{dialog}</>
}

// ---- Website Settings -----------------------------------------------------------------------------------------------
const TEXTS: [string, string, string?][] = [['site_url', 'Website address', 'The domain chosen by RADX, like https://www.example.com. Used for search engines and links from the app.'], ['company_name', 'Company name'], ['tagline', 'Tagline'], ['support_email', 'Support email', 'Shown publicly.'], ['support_phone', 'Support phone', 'Shown publicly.'], ['address', 'Address', 'Shown publicly.'], ['notice', 'Notice', 'A line at the top of every page, for example during maintenance. Empty hides it.']]
const SWITCHES: [string, string][] = [['contact_enabled', 'Contact form is open. Messages arrive in Requests.'], ['show_plans', 'Show the published plans and prices from Subscription Management.'], ['indexing_enabled', 'Let search engines list the website. Switch on when the site is ready and the address is set.']]
export function WebsiteSettings() { const q = useSite(); return q.data ? <SettingsForm key={String(q.data.settings.updated_at)} d={q.data} reload={q.reload} /> : <State q={q} /> }
function SettingsForm({ d, reload }: { d: Site; reload: () => Promise<void> }) {
  const [f, setF] = useState<Record<string, any>>(d.settings); const [ask, dialog] = useAsk(); const keys = [...TEXTS.map(([k]) => k), ...SWITCHES.map(([k]) => k), ...(d.is_owner ? ['update_public_key'] : [])]; const changed = keys.filter((k) => (f[k] ?? '') !== (d.settings[k] ?? '')); useUnsaved(changed.length > 0)
  const save = () => ask({ title: 'Save website settings?', description: changed.includes('update_public_key') ? 'You are changing the update key. Installed apps only trust the key they were built with, so a new key cuts them off from updates until they are reinstalled.' : 'The public website changes within about a minute.', danger: changed.includes('update_public_key') && !!d.settings.update_public_key, confirmLabel: 'Save', run: async (r) => { await act('settings', Object.fromEntries(changed.map((k) => [k, f[k] ?? ''])), r); toast('Settings saved'); await reload() } })
  return <><PageHeader title="Website Settings" actions={d.can_manage && <button className="btn btn-primary" disabled={!changed.length} onClick={save}>Save</button>} />{!d.can_manage && <ReadOnly />}
    <fieldset className="plain" disabled={!d.can_manage}><Card title="Company and contact"><div className="stack">{TEXTS.map(([k, l, h]) => <Field key={k} label={l} hint={h}><input value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div></Card>
      <Card title="Options"><div className="stack">{SWITCHES.map(([k, l]) => <label className="check" key={k}><input type="checkbox" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {l}</label>)}</div></Card>
      <Card title="Update key" subtitle="The public half of the key that signs updates. Only the RADX Super Admin can change it."><Field label="Public key" hint="Paste the contents of radx-update.key.pub. Never paste the private key here."><textarea rows={3} className="mono" disabled={!d.is_owner} value={f.update_public_key ?? ''} onChange={(e) => setF({ ...f, update_public_key: e.target.value })} /></Field></Card></fieldset>{dialog}</>
}
