import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity, BarChart3, Bell, Boxes, Building2, Cctv, Cpu, CreditCard, Database, FileText, Gauge, Globe, HardDrive, LayoutDashboard, LogOut, Mail,
  Map as MapIcon, Menu, Moon, Package, Plug, Search, Settings, ShieldAlert, Sun, Users, Wrench, Inbox,
} from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'

export const NAV: { to: string; label: string; icon: typeof Gauge; perm: string; group: string }[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, perm: 'overview.read', group: 'Platform' },
  { to: '/schools', label: 'Schools & Tenants', icon: Building2, perm: 'schools.read', group: 'Platform' },
  { to: '/users', label: 'Users', icon: Users, perm: 'users.read', group: 'Platform' },
  { to: '/analytics', label: 'Analytics', icon: BarChart3, perm: 'analytics.read', group: 'Platform' },
  { to: '/database', label: 'Database', icon: Database, perm: 'database.read', group: 'Infrastructure' },
  { to: '/storage', label: 'Storage', icon: HardDrive, perm: 'storage.read', group: 'Infrastructure' },
  { to: '/ai', label: 'AI & Agents', icon: Cpu, perm: 'ai.read', group: 'Infrastructure' },
  { to: '/subscriptions', label: 'Subscription Management', icon: Package, perm: 'billing.read', group: 'Business' },
  { to: '/billing', label: 'Payments & Billing', icon: CreditCard, perm: 'billing.read', group: 'Business' },
  { to: '/campus-safety', label: 'Campus Safety', icon: Cctv, perm: 'safety.read', group: 'Business' },
  { to: '/website', label: 'Website & Application Releases', icon: Globe, perm: 'website.read', group: 'Business' },
  { to: '/emails', label: 'Emails', icon: Mail, perm: 'emails.read', group: 'Business' },
  { to: '/connectors', label: 'Connectors', icon: Plug, perm: 'connectors.read', group: 'Business' },
  { to: '/requests', label: 'Requests', icon: Inbox, perm: 'requests.read', group: 'Operations' },
  { to: '/notifications', label: 'Notifications', icon: Bell, perm: 'notifications.read', group: 'Operations' },
  { to: '/security', label: 'Security Center', icon: ShieldAlert, perm: 'security.read', group: 'Operations' },
  { to: '/dependencies', label: 'Dependencies', icon: Wrench, perm: 'health.read', group: 'Operations' },
  { to: '/maps', label: 'Maps', icon: MapIcon, perm: 'maps.read', group: 'Insights' },
  { to: '/usage', label: 'Usage', icon: Gauge, perm: 'usage.read', group: 'Insights' },
  { to: '/logs', label: 'System Logs', icon: FileText, perm: 'logs.read', group: 'Insights' },
  { to: '/settings', label: 'Platform Settings', icon: Settings, perm: 'settings.read', group: 'Insights' },
]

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
          if (fresh.length) {
            setToasts((t) => [...t, ...fresh].slice(-4))
            fresh.forEach((n) => window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== n.id)), 8000))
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

  const groups = useMemo(() => {
    const g: Record<string, typeof NAV> = {}
    NAV.filter((n) => can(n.perm)).forEach((n) => { (g[n.group] ??= []).push(n) })
    return g
  }, [can])

  return (
    <div className={`app ${open ? 'nav-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><img src="/radx.svg" alt="" width={26} height={26} /><div><strong>{me?.settings.platform_name ?? 'RADX Control Center'}</strong><span>powered by RADX</span></div></div>
        <nav>
          {Object.entries(groups).map(([group, items]) => (
            <div key={group} className="nav-group"><span className="nav-group-label">{group}</span>
              {items.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                <n.icon size={16} /><span>{n.label}</span>{n.to === '/notifications' && unread > 0 && <em className="nav-badge">{unread > 99 ? '99+' : unread}</em>}</NavLink>)}
            </div>
          ))}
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

function GlobalSearch() {
  const { can } = useAuth()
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
    ...NAV.filter((n) => can(n.perm) && n.label.toLowerCase().includes(s)).map((n) => ({ label: n.label, hint: 'Page', to: n.to })),
    ...(schools ?? []).filter((x) => `${x.school_name} ${x.school_id} ${x.city}`.toLowerCase().includes(s)).slice(0, 6).map((x) => ({ label: x.school_name, hint: x.school_id, to: `/schools/${x.school_id}` })),
    ...(requests ?? []).filter((x) => `${x.request_no} ${x.title}`.toLowerCase().includes(s)).slice(0, 5).map((x) => ({ label: x.title, hint: x.request_no, to: `/requests/${x.id}` })),
  ].slice(0, 12) : []
  return (
    <div className="gsearch">
      <Search size={15} />
      <input ref={box} placeholder="Search schools, requests, pages…  (Ctrl K)" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { navigate(results[0].to); setQ('') } }} aria-label="Global search" />
      {focus && s && <div className="gsearch-results">{results.length ? results.map((r) => <button key={r.to + r.hint} onMouseDown={() => { navigate(r.to); setQ('') }}><span>{r.label}</span><small>{r.hint}</small></button>) : <div className="muted small pad">No matches</div>}</div>}
    </div>
  )
}

export function Boxed({ children }: { children: ReactNode }) { return <div className="boxed"><Boxes size={14} />{children}</div> }
