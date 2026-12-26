import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity, Bell, Boxes, ChevronDown, CloudDownload, Database, ExternalLink, FileText, Globe, LayoutDashboard, LogOut, Mail,
  Menu, Moon, Search, Settings, ShieldAlert, Sun, Wrench,
} from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { lastProduct, PRODUCT_CONSOLES, productBase, rememberProduct, STATUS_LABEL, useProducts, type NavItem, type Product } from '../lib/products'

/** Company-wide screens: they cover RADX as a whole, whatever the product. Product screens live in lib/products.tsx. */
export const NAV: NavItem[] = [
  { to: '/', label: 'Company Overview', icon: LayoutDashboard, perm: 'overview.read', group: 'RADX' },
  { to: '/products', label: 'Products', icon: Boxes, perm: '', group: 'RADX' },
  { to: '/website', label: 'Website & Application Releases', icon: Globe, perm: 'website.read', group: 'RADX' },
  { to: '/software-updates', label: 'Software Updates', icon: CloudDownload, perm: 'releases.read', group: 'RADX' },
  { to: '/emails', label: 'Emails', icon: Mail, perm: 'emails.read', group: 'RADX' },
  { to: '/notifications', label: 'Notifications', icon: Bell, perm: 'notifications.read', group: 'Operations' },
  { to: '/security', label: 'Security Center', icon: ShieldAlert, perm: 'security.read', group: 'Operations' },
  { to: '/dependencies', label: 'Dependencies', icon: Wrench, perm: 'health.read', group: 'Operations' },
  { to: '/logs', label: 'System Logs', icon: FileText, perm: 'logs.read', group: 'Operations' },
  { to: '/database', label: 'Database', icon: Database, perm: 'database.read', group: 'Infrastructure' },
  { to: '/settings', label: 'Platform Settings', icon: Settings, perm: 'settings.read', group: 'Infrastructure' },
]

/** Every screen the admin can open: company screens plus each product's console. */
export function allNav(products: Product[] | null): NavItem[] {
  const out = [...NAV]
  for (const p of products ?? []) for (const n of PRODUCT_CONSOLES[p.slug] ?? []) out.push({ ...n, to: productBase(p.slug) + n.to, label: n.to ? `${p.name}: ${n.label}` : `${p.name} overview`, group: p.name })
  return out
}

export function useTheme() {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem('radx-control-theme') ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('radx-control-theme', theme) }, [theme])
  return [theme, setTheme] as const
}

type Toast = { id: number; title: string; priority: string; link?: string | null }

export function Layout({ children }: { children: ReactNode }) {
  const { me, can, signOut } = useAuth()
  const [theme, setTheme] = useTheme()
  const [unread, setUnread] = useState(me?.unread_notifications ?? 0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const loc = useLocation()
  const navigate = useNavigate()
  useEffect(() => { setOpen(false); setMenu(false) }, [loc.pathname])

  // Notifications are persisted server-side; the browser polls them through the session proxy (no token in the page).
  const lastSeen = useRef<number | null>(null)
  useEffect(() => {
    if (!can('notifications.read')) return
    let stopped = false
    const poll = async () => {
      try {
        const r = await api<{ unread: number; rows: { id: number; title: string; priority: string; link: string | null }[] }>('notifications.list', { p_unread_only: true, p_page: 0 })
        if (stopped) return
        setUnread(r.unread)
        const items = r.rows ?? []
        const newest = items.reduce((m, n) => Math.max(m, n.id), lastSeen.current ?? 0)
        if (lastSeen.current !== null) {
          const fresh = items.filter((n) => n.id > (lastSeen.current as number)).slice(0, 3)
          fresh.forEach((n) => window.dispatchEvent(new CustomEvent('radx:notification', { detail: n })))
          // Software Updates tells the result itself while it is open
          const tell = fresh.filter((n) => !(location.pathname === '/software-updates' && n.link?.startsWith('/software-updates')))
          if (tell.length) {
            setToasts((t) => [...t, ...tell].slice(-4))
            tell.forEach((n) => window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== n.id)), 8000))
          }
        }
        lastSeen.current = newest
      } catch { /* session errors are handled globally */ }
    }
    poll()
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') poll() }, 20000)
    window.addEventListener('radx:notifications-read', poll)
    return () => { stopped = true; window.clearInterval(t); window.removeEventListener('radx:notifications-read', poll) }
  }, [can])

  // Local toasts (for example a blocked export).
  useEffect(() => {
    const onToast = (e: Event) => {
      const id = -Date.now()
      const d = (e as CustomEvent<{ title: string; priority: string }>).detail
      setToasts((t) => [...t, { id, title: d.title, priority: d.priority, link: null }].slice(-4))
      window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 8000)
    }
    window.addEventListener('radx:toast', onToast)
    return () => window.removeEventListener('radx:toast', onToast)
  }, [])

  const { products } = useProducts()
  const groups = useMemo(() => {
    const g: Record<string, NavItem[]> = {}
    NAV.filter((n) => !n.perm || can(n.perm)).forEach((n) => { (g[n.group] ??= []).push(n) })
    return g
  }, [can])
  // The product being worked on: the one in the address, else the last one picked, else the first live product.
  const urlSlug = loc.pathname.match(/^\/p\/([a-z0-9-]+)/)?.[1] ?? null
  useEffect(() => { if (urlSlug) rememberProduct(urlSlug) }, [urlSlug])
  const current: Product | undefined = products?.find((p) => p.slug === (urlSlug ?? lastProduct())) ?? products?.find((p) => p.status === 'live') ?? products?.[0]
  const productNav = current ? (PRODUCT_CONSOLES[current.slug] ?? [{ to: '', label: 'Product home', icon: Boxes, perm: '' }]).filter((n) => !n.perm || can(n.perm)) : []

  return (
    <div className={`app ${open ? 'nav-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><img src="/radx.svg" alt="" width={26} height={26} /><div><strong>{me?.settings.platform_name ?? 'RADX Control Center'}</strong><span>All RADX products</span></div></div>
        <nav>
          {Object.entries(groups).slice(0, 1).map(([group, items]) => <NavGroup key={group} group={group} items={items} unread={unread} />)}
          {current && <div className="nav-group product-group" style={current.accent_color ? { ['--product' as string]: current.accent_color } : undefined}>
            <ProductSwitcher products={products ?? []} current={current} />
            {productNav.map((n) => { const to = productBase(current.slug) + n.to
              return <NavLink key={to} to={to} end={!n.to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><n.icon size={16} /><span>{n.label}</span></NavLink> })}
            {current.app_url && <a className="nav-item nav-ext" href={current.app_url} target="_blank" rel="noreferrer"><ExternalLink size={16} /><span>Open {current.name}</span></a>}
          </div>}
          {Object.entries(groups).slice(1).map(([group, items]) => <NavGroup key={group} group={group} items={items} unread={unread} />)}
        </nav>
        <div className="sidebar-foot"><Activity size={13} /><span>{me?.settings.maintenance_mode ? 'Maintenance notice is ON' : 'All actions are audited'}</span></div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn mobile-only" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={18} /></button>
          <GlobalSearch />
          <div className="topbar-right">
            {can('notifications.read') && <button className="icon-btn bell" onClick={() => navigate('/notifications')} aria-label={`${unread} unread notifications`}><Bell size={18} />{unread > 0 && <span className="bell-dot">{unread > 99 ? '99+' : unread}</span>}</button>}
            <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
            <div className="usermenu">
              <button className="user-btn" onClick={() => setMenu(!menu)}><span className="avatar">{(me?.full_name || me?.email || '?').slice(0, 1).toUpperCase()}</span><span className="user-meta"><strong>{me?.full_name || me?.email}</strong><small>{me?.role_name}</small></span></button>
              {menu && <div className="dropdown">
                <div className="dropdown-head"><strong>{me?.email}</strong><small>{me?.role_name}</small></div>
                <button onClick={() => navigate('/settings?tab=account')}>My account</button>
                <button onClick={() => signOut('Signed out.')}><LogOut size={14} />Sign out</button>
                <button onClick={() => signOut('Signed out on all devices.', true)}><LogOut size={14} />Sign out everywhere</button>
              </div>}
            </div>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
      <div className="toasts" aria-live="polite">{toasts.map((t) => <button key={t.id} className={`toast toast-${t.priority}`} onClick={() => { if (t.link) navigate(t.link); setToasts((x) => x.filter((y) => y.id !== t.id)) }}><Bell size={14} />{t.title}</button>)}</div>
    </div>
  )
}

function NavGroup({ group, items, unread }: { group: string; items: NavItem[]; unread: number }) {
  return (
    <div className="nav-group"><span className="nav-group-label">{group}</span>
      {items.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <n.icon size={16} /><span>{n.label}</span>{n.to === '/notifications' && unread > 0 && <em className="nav-badge">{unread > 99 ? '99+' : unread}</em>}</NavLink>)}
    </div>
  )
}

/** Picks which RADX product the product section of the menu shows. */
function ProductSwitcher({ products, current }: { products: Product[]; current: Product }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close)
  }, [open])
  const pick = (p: Product) => { rememberProduct(p.slug); setOpen(false); navigate(productBase(p.slug)) }
  return (
    <div className="pswitch" ref={ref}>
      <span className="nav-group-label">Product</span>
      <button className="pswitch-btn" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}>
        <span className="pdot" style={{ background: current.accent_color ?? 'var(--brand)' }} />
        <span className="pswitch-name"><strong>{current.name}</strong><small>{STATUS_LABEL[current.status]}</small></span>
        <ChevronDown size={15} />
      </button>
      {open && <div className="pswitch-menu" role="listbox" aria-label="RADX products">
        {products.map((p) => <button key={p.slug} role="option" aria-selected={p.slug === current.slug} className={p.slug === current.slug ? 'active' : ''} onClick={() => pick(p)}>
          <span className="pdot" style={{ background: p.accent_color ?? 'var(--brand)' }} /><span>{p.name}</span><small>{STATUS_LABEL[p.status]}</small></button>)}
        <button className="pswitch-all" onClick={() => { setOpen(false); navigate('/products') }}><Boxes size={14} />All products</button>
      </div>}
    </div>
  )
}

function GlobalSearch() {
  const { can } = useAuth()
  const { products } = useProducts()
  const [q, setQ] = useState(''); const [focus, setFocus] = useState(false)
  const [schools, setSchools] = useState<{ school_id: string; school_name: string; city: string }[] | null>(null)
  const [requests, setRequests] = useState<{ id: string; request_no: string; title: string }[] | null>(null)
  const navigate = useNavigate(); const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.current?.focus() } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])
  useEffect(() => {
    if (!focus) return
    if (schools === null && can('schools.read')) api('schools.list').then(setSchools).catch(() => setSchools([]))
    if (requests === null && can('requests.read')) api('requests.list', {}).then((r) => setRequests(r.rows)).catch(() => setRequests([]))
  }, [focus, schools, requests, can])
  const s = q.trim().toLowerCase()
  const results = s ? [
    ...(products ?? []).filter((p) => `${p.name} ${p.slug}`.toLowerCase().includes(s)).map((p) => ({ label: p.name, hint: 'Product', to: productBase(p.slug) })),
    ...allNav(products).filter((n) => (!n.perm || can(n.perm)) && n.label.toLowerCase().includes(s)).map((n) => ({ label: n.label, hint: 'Page', to: n.to })),
    ...(schools ?? []).filter((x) => `${x.school_name} ${x.school_id} ${x.city}`.toLowerCase().includes(s)).slice(0, 6).map((x) => ({ label: x.school_name, hint: `Acadamix school · ${x.school_id}`, to: `/p/acadamix/schools/${x.school_id}` })),
    ...(requests ?? []).filter((x) => `${x.request_no} ${x.title}`.toLowerCase().includes(s)).slice(0, 5).map((x) => ({ label: x.title, hint: x.request_no, to: `/p/acadamix/requests/${x.id}` })),
  ].slice(0, 12) : []
  return (
    <div className="gsearch">
      <Search size={15} />
      <input ref={box} placeholder="Search products, pages, schools…  (Ctrl K)" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { navigate(results[0].to); setQ('') } }} aria-label="Global search" />
      {focus && s && <div className="gsearch-results">{results.length ? results.map((r) => <button key={r.to + r.hint} onMouseDown={() => { navigate(r.to); setQ('') }}><span>{r.label}</span><small>{r.hint}</small></button>) : <div className="muted small pad">No matches</div>}</div>}
    </div>
  )
}

export function Boxed({ children }: { children: ReactNode }) { return <div className="boxed"><Boxes size={14} />{children}</div> }
