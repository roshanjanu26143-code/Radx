import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Boxes, ExternalLink, Pencil, Plus } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { fmtDate, fmtNum } from '../lib/format'
import { PRODUCT_CONSOLES, productBase, STATUS_LABEL, useProducts, type Product } from '../lib/products'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, Kpi, KV, Loading, Note, PageHeader } from '../components/ui'

const TONE: Record<Product['status'], string> = { live: 'active', in_development: 'in_progress', planned: 'pending', retired: 'disabled' }
const StatusBadge = ({ p }: { p: Product }) => <Badge value={TONE[p.status]} label={STATUS_LABEL[p.status]} />
const hasConsole = (p: Product) => Boolean(PRODUCT_CONSOLES[p.slug])

function customers(p: Product) {
  if (!p.customers) return hasConsole(p) ? '0' : 'Not tracked yet'
  return `${fmtNum(p.customers.total)} (${fmtNum(p.customers.active)} active)`
}

/** RADX as a whole: every product side by side, then the company-wide areas. */
export function CompanyOverview() {
  const { products, canManage, error, reload } = useProducts()
  const { can } = useAuth()
  const [adding, setAdding] = useState(false)
  if (!products) return <Loading />
  const live = products.filter((p) => p.status === 'live')
  const building = products.filter((p) => p.status === 'in_development' || p.status === 'planned')
  return (
    <>
      <PageHeader title="RADX Company Overview" description="RADX is the parent company. Each product below has its own customers, screens and releases."
        actions={canManage && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={15} />Add product</button>} />
      {error && <ErrorState error={new Error(error)} retry={reload} />}
      <div className="kpis">
        <Kpi label="Products" value={fmtNum(products.filter((p) => p.status !== 'retired').length)} />
        <Kpi label="Live products" value={fmtNum(live.length)} />
        <Kpi label="In development or planned" value={fmtNum(building.length)} />
        <Kpi label="Downloads, last 30 days" value={fmtNum(products.reduce((s, p) => s + Number(p.downloads_30d || 0), 0))} hint="Installer downloads started, all products" />
      </div>
      <div className="product-grid">
        {products.map((p) => <ProductCard key={p.slug} p={p} />)}
        {canManage && <button className="product-card product-add" onClick={() => setAdding(true)}><Plus size={20} /><strong>Add a product</strong><span className="muted small">Start a new RADX product. It stays hidden from the public website until you show it.</span></button>}
      </div>
      <Card title="Company-wide areas" subtitle="These cover every product">
        <ul className="list">
          {can('website.read') && <li><Link to="/website">Website & Application Releases</Link><small className="muted">Public website text and Windows releases, per product</small></li>}
          {can('security.read') && <li><Link to="/security">Security Center</Link><small className="muted">Failed sign-ins, blocked requests, open security events</small></li>}
          {can('health.read') && <li><Link to="/dependencies">Dependencies</Link><small className="muted">Health of the shared services every product runs on</small></li>}
          {can('logs.read') && <li><Link to="/logs">System Logs</Link><small className="muted">Tamper-evident audit trail of every admin action</small></li>}
          {can('settings.read') && <li><Link to="/settings">Platform Settings</Link><small className="muted">RADX admins, roles and global settings</small></li>}
        </ul>
      </Card>
      {adding && <ProductDialog onClose={() => setAdding(false)} onDone={reload} />}
    </>
  )
}


function ProductCard({ p }: { p: Product }) {
  return (
    <div className="product-card" style={p.accent_color ? { ['--product' as string]: p.accent_color } : undefined}>
      <div className="product-card-head"><span className="product-mark"><Boxes size={18} /></span><div><strong>{p.name}</strong><div className="small muted">{p.tagline || 'No tagline yet'}</div></div><StatusBadge p={p} /></div>
      <KV items={[
        [p.customer_label, customers(p)],
        ['Latest stable release', p.latest_release ?? 'None published'],
        ['Downloads, 30 days', fmtNum(p.downloads_30d)],
        ['On public website', p.is_public ? 'Shown' : 'Hidden'],
      ]} />
      <div className="row-gap wrap">
        <Link className="btn btn-sm btn-primary" to={productBase(p.slug)}>{hasConsole(p) ? 'Open console' : 'Product page'}</Link>
        {p.app_url && <a className="btn btn-sm" href={p.app_url} target="_blank" rel="noreferrer"><ExternalLink size={13} />Open app</a>}
      </div>
    </div>
  )
}

/** List of all products, with add and edit for the Super Owner. */
export function ProductsPage() {
  const { products, canManage, error, reload } = useProducts()
  const [edit, setEdit] = useState<Product | null | 'new'>(null)
  if (!products) return <Loading />
  return (
    <>
      <PageHeader title="Products" description="Every app RADX makes. Releases, the public website and the menu on the left all use this list."
        actions={canManage && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={15} />Add product</button>} />
      {error && <ErrorState error={new Error(error)} retry={reload} />}
      {!canManage && <Note>Only the Super Owner (or a role given “Products” management) can add or change products.</Note>}
      <Card>
        <DataTable rows={products} searchKeys={['name', 'slug', 'status']} empty="No products yet."
          columns={[
            { key: 'name', label: 'Product', render: (p) => <><Link to={productBase(p.slug)}><strong>{p.name}</strong></Link><div className="small muted">{p.slug}</div></>, sort: (p) => p.name },
            { key: 'status', label: 'Status', render: (p) => <StatusBadge p={p} />, sort: (p) => p.status },
            { key: 'customers', label: 'Customers', render: (p) => <>{customers(p)}<div className="small muted">{p.customer_label}</div></> },
            { key: 'latest_release', label: 'Latest release', render: (p) => p.latest_release ?? '—' },
            { key: 'is_public', label: 'Website', render: (p) => (p.is_public ? 'Shown' : 'Hidden') },
            { key: 'app_url', label: 'App', render: (p) => (p.app_url ? <a href={p.app_url} target="_blank" rel="noreferrer">{p.app_url.replace(/^https:\/\//, '')}</a> : '—') },
            ...(canManage ? [{ key: 'edit', label: '', render: (p: Product) => <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setEdit(p) }}><Pencil size={13} />Edit</button> }] : []),
          ]} />
      </Card>
      {edit && <ProductDialog product={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={reload} />}
    </>
  )
}

/** Home of a product that has no Control Center screens yet. */
export function ProductHome({ product: p }: { product: Product }) {
  const { canManage, reload } = useProducts()
  const [edit, setEdit] = useState(false)
  return (
    <>
      <PageHeader title={p.name} description={p.tagline || 'A RADX product.'}
        actions={<>{p.app_url && <a className="btn" href={p.app_url} target="_blank" rel="noreferrer"><ExternalLink size={14} />Open app</a>}{canManage && <button className="btn btn-primary" onClick={() => setEdit(true)}><Pencil size={14} />Edit product</button>}</>} />
      <div className="grid-2">
        <Card title="About this product">
          <KV items={[
            ['Status', <StatusBadge key="s" p={p} />],
            ['Address name', p.slug],
            ['Customers are called', p.customer_label],
            ['App link', p.app_url ?? 'Not set'],
            ['Launched', p.launched_at ? fmtDate(p.launched_at) : 'Not launched'],
            ['Public website', p.is_public ? 'Shown' : 'Hidden'],
            ['Added', fmtDate(p.created_at)],
          ]} />
        </Card>
        <Card title="Releases">
          <KV items={[['Latest stable release', p.latest_release ?? 'None published'], ['Published versions', fmtNum(p.releases_published)], ['Downloads, 30 days', fmtNum(p.downloads_30d)]]} />
          <div className="row-gap" style={{ marginTop: 12 }}><Link className="btn btn-sm" to="/website/versions">Manage releases</Link><Link className="btn btn-sm" to="/website">Website text</Link></div>
        </Card>
      </div>
      <Empty title={`No ${p.name} console yet`}>
        {p.name} has no customer records or admin screens in the Control Center yet, so nothing is shown here rather than made-up numbers.
        Its screens (customers, usage, billing and so on) are added to this menu when the {p.name} app is built.
      </Empty>
      {edit && <ProductDialog product={p} onClose={() => setEdit(false)} onDone={reload} />}
    </>
  )
}

const slugify = (s: string) => s.toLowerCase().replace(/^radx\s+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41)

function ProductDialog({ product, onClose, onDone }: { product?: Product; onClose: () => void; onDone: () => Promise<void> }) {
  const isNew = !product
  const [f, setF] = useState({
    name: product?.name ?? '', slug: product?.slug ?? '', tagline: product?.tagline ?? '', status: product?.status ?? 'in_development',
    customer_label: product?.customer_label ?? 'Customers', app_url: product?.app_url ?? '', accent_color: product?.accent_color ?? '', launched_at: product?.launched_at ?? '',
  })
  const [slugTouched, setSlugTouched] = useState(!isNew)
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'name' && !slugTouched ? { slug: slugify(v) } : {}) }))
  const submit = async (reason: string) => {
    if (f.name.trim().length < 2) throw new Error('Enter the product name.')
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(f.slug)) throw new Error('The address name must start with a letter and use only lower-case letters, digits and dashes.')
    if (f.app_url && !/^https:\/\//.test(f.app_url)) throw new Error('The app link must start with https://')
    if (f.accent_color && !/^#[0-9a-fA-F]{6}$/.test(f.accent_color)) throw new Error('The colour must look like #2563eb.')
    const params: Record<string, unknown> = { slug: f.slug, name: f.name.trim(), tagline: f.tagline.trim(), status: f.status, customer_label: f.customer_label.trim(), app_url: f.app_url.trim(), accent_color: f.accent_color }
    if (!isNew) params.launched_at = f.launched_at
    await api('products.action', { p_action: isNew ? 'create' : 'update', p_params: params, p_reason: reason })
    await onDone()
    window.dispatchEvent(new CustomEvent('radx:toast', { detail: { title: isNew ? `${f.name} added` : `${f.name} saved`, priority: 'normal' } }))
  }
  return (
    <ActionDialog title={isNew ? 'Add a RADX product' : `Edit ${product.name}`} confirmLabel={isNew ? 'Add product' : 'Save'} onClose={onClose} onConfirm={submit}
      description={isNew ? 'The new product starts hidden from the public website. You can describe it and show it from Website & Application Releases.' : undefined}>
      <div className="grid-2">
        <label className="field"><span>Product name</span><input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="RADX Clinic" maxLength={80} /></label>
        <label className="field"><span>Address name {isNew ? '(cannot change later)' : ''}</span><input value={f.slug} disabled={!isNew} onChange={(e) => { setSlugTouched(true); set('slug', e.target.value.toLowerCase()) }} placeholder="clinic" maxLength={41} /></label>
      </div>
      <label className="field"><span>One-line description</span><input value={f.tagline} onChange={(e) => set('tagline', e.target.value)} maxLength={200} /></label>
      <div className="grid-2">
        <label className="field"><span>Status</span><select value={f.status} onChange={(e) => set('status', e.target.value)}>
          {(['planned', 'in_development', 'live', 'retired'] as const).filter((s) => !(product?.slug === 'acadamix' && s === 'retired')).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
        <label className="field"><span>Customers are called</span><input value={f.customer_label} onChange={(e) => set('customer_label', e.target.value)} placeholder="Schools, Clinics, Shops…" maxLength={40} /></label>
        <label className="field"><span>App link (optional)</span><input value={f.app_url} onChange={(e) => set('app_url', e.target.value)} placeholder="https://…" /></label>
        <label className="field"><span>Colour (optional)</span><div className="row-gap color-pick"><input type="color" value={f.accent_color || '#2563eb'} onChange={(e) => set('accent_color', e.target.value)} aria-label="Pick colour" /><input value={f.accent_color} onChange={(e) => set('accent_color', e.target.value)} placeholder="#2563eb" maxLength={7} /></div></label>
        {!isNew && <label className="field"><span>Launch date</span><input type="date" value={f.launched_at} onChange={(e) => set('launched_at', e.target.value)} /></label>}
      </div>
      {f.status === 'retired' && <Note tone="warn">A retired product is hidden from the public website. Its releases and history are kept.</Note>}
    </ActionDialog>
  )
}
