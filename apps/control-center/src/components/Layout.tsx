import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Bell, Building, ChevronRight, ExternalLink, LogOut, Menu, PanelLeft, Search, ShieldCheck, SlidersHorizontal, TriangleAlert, UserRound } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { useDismiss } from '../lib/focus'
import { fmtAgo } from '../lib/format'
import { areas as areasOf, locate, type Area } from '../lib/nav'
import { rememberPath, usePrefs } from '../lib/prefs'
import { useProducts } from '../lib/products'
import { Command } from './Command'
import { Seg } from './ui'

type Notice = { id: number; title: string; body?: string | null; priority: string; link: string | null; created_at?: string }
type Toast = { id: number; title: string; priority: string; link?: string | null }
const LAMP: Record<string, string> = { critical: 'down', high: 'degraded', normal: 'ok', low: '' }

export function Layout({ children }: { children: ReactNode }) {
  const { me, can, signOut } = useAuth()
  const prefs = usePrefs()
  const [unread, setUnread] = useState(me?.unread_notifications ?? 0)
  const [latest, setLatest] = useState<Notice[]>([])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [open, setOpen] = useState(false), [find, setFind] = useState(false), [wide, setWide] = useState(false)
  const loc = useLocation(), navigate = useNavigate(), page = useRef<HTMLElement>(null)
  const { products } = useProducts()
  const list = useMemo(() => areasOf(products, can), [products, can])
  const { area, page: here } = locate(list, loc.pathname)
  const deeper = here && loc.pathname !== here.to

  // a new page starts at the top, closes the menu, and gets its own title and a place in "Opened recently"
  const first = useRef(true)
  useEffect(() => {
    setOpen(false); window.scrollTo(0, 0)
    document.querySelector('.subnav .active')?.scrollIntoView({ block: 'nearest', inline: 'center' })
    if (!first.current) page.current?.focus({ preventScroll: true })
    first.current = false
  }, [loc.pathname])
  useEffect(() => { document.title = here ? `${here.label} | ${area?.title ?? 'RADX'}` : 'RADX Control Center'; if (here) rememberPath(here.to) }, [here, area])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.('input,textarea,select,[contenteditable]')
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFind((f) => !f) }
      else if (e.key === '/' && !typing && !document.querySelector('[aria-modal]')) { e.preventDefault(); setFind(true) }
      else if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])

  // Notifications are persisted server-side; the browser polls them through the session proxy (no token in the page).
  const lastSeen = useRef<number | null>(null)
  useEffect(() => {
    if (!can('notifications.read')) return
    let stopped = false
    const poll = async () => {
      try {
        const r = await api<{ unread: number; rows: Notice[] }>('notifications.list', { p_unread_only: true, p_page: 0 })
        if (stopped) return
        const items = r.rows ?? []
        setUnread(r.unread); setLatest(items.slice(0, 6))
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

  const closeFind = useCallback(() => setFind(false), [])
  return (
    <div className={`app ${open ? 'nav-open' : ''} ${wide ? 'focus' : ''}`}>
      <a className="skip" href="#page" onClick={(e) => { e.preventDefault(); page.current?.focus() }}>Skip to the page</a>
      <nav className="rail" aria-label="Areas">
        <Link to="/" className="rail-logo" aria-label="RADX Control Center, overview"><img src="/radx.svg" alt="" width={40} height={40} /></Link>
        {list.map((a) => <RailItem key={a.id} area={a} active={a.id === area?.id} unread={a.id === 'operations' ? unread : 0} />)}
      </nav>
      <nav className="pages" aria-label={area ? `${area.title} pages` : 'Pages'}>
        <div className="pages-head"><strong>{area?.title ?? me?.settings.platform_name ?? 'RADX'}</strong>{area?.hint && <small>{area.hint}</small>}</div>
        {area && [...new Set(area.items.map((n) => n.group))].map((g) => <div className="nav-group" key={g}>
          {g && <span className="nav-group-label">{g}</span>}
          {area.items.filter((n) => n.group === g).map((n) => <Link key={n.to} to={n.to} className={`nav-item ${here?.to === n.to ? 'active' : ''}`} aria-current={here?.to === n.to ? 'page' : undefined}>
            <n.icon size={17} aria-hidden /><span>{n.label}</span>{n.to === '/notifications' && unread > 0 && <em className="count" style={{ fontStyle: 'normal' }}>{unread > 99 ? '99+' : unread}</em>}</Link>)}
        </div>)}
        {area?.product?.app_url && <div className="nav-group"><a className="nav-item" href={area.product.app_url} target="_blank" rel="noreferrer"><ExternalLink size={17} aria-hidden /><span>Open {area.label}</span></a></div>}
        <div className="pages-foot">{me?.settings.maintenance_mode ? <><TriangleAlert size={15} aria-hidden />Maintenance notice is on</> : <><ShieldCheck size={15} aria-hidden />Every action is recorded</>}</div>
      </nav>
      <button className="scrim" aria-label="Close the menu" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)} />
      <div className="main">
        <header className="topbar">
          <button className="icon-btn mobile-only" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}><Menu size={20} /></button>
          <button className="icon-btn wide-only" onClick={() => setWide(!wide)} aria-label={wide ? 'Show the page list' : 'Hide the page list'} aria-pressed={wide} title={wide ? 'Show the page list' : 'Hide the page list'}><PanelLeft size={18} /></button>
          <div className="crumbs">
            {area && <Link to={area.items[0].to}>{area.title}</Link>}{here && <><ChevronRight size={14} aria-hidden />{deeper ? <Link to={here.to}>{here.label}</Link> : <strong>{here.label}</strong>}</>}
          </div>
          <div className="topbar-right">
            <button className="find-btn" onClick={() => setFind(true)} aria-label="Search"><Search size={16} aria-hidden /><span>Find anything</span><kbd>Ctrl K</kbd></button>
            {can('notifications.read') && <BellMenu unread={unread} rows={latest} />}
            <Account me={me} prefs={prefs} signOut={signOut} />
          </div>
        </header>
        <main className="content" id="page" tabIndex={-1} ref={page}>{children}</main>
      </div>
      {find && <Command areas={list} onClose={closeFind} setTheme={prefs.setTheme} />}
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <button key={t.id} className={`toast toast-${t.priority}`} onClick={() => { if (t.link) navigate(t.link); setToasts((x) => x.filter((y) => y.id !== t.id)) }}><Bell size={15} aria-hidden /><span>{t.title}</span></button>)}</div>
    </div>
  )
}

function RailItem({ area: a, active, unread }: { area: Area; active: boolean; unread: number }) {
  return (
    <Link to={a.items[0].to} className={`rail-item ${active ? 'active' : ''}`} aria-current={active ? 'true' : undefined} title={a.title}>
      {a.product ? <span aria-hidden className="rail-mark" style={a.product.accent_color ? { ['--product' as string]: a.product.accent_color } : undefined}>{a.label.slice(0, 1).toUpperCase()}</span> : a.id === 'company' ? <Building size={21} aria-hidden /> : <SlidersHorizontal size={21} aria-hidden />}
      {a.label}{unread > 0 && <span className="count" aria-label={`${unread} unread notifications`}>{unread > 99 ? '99+' : unread}</span>}
    </Link>
  )
}

function BellMenu({ unread, rows }: { unread: number; rows: Notice[] }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null), navigate = useNavigate(), loc = useLocation()
  useDismiss(ref, open, () => setOpen(false))
  useEffect(() => setOpen(false), [loc.pathname])
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${unread} unread notifications`}><Bell size={19} />{unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}</button>
      {open && <div className="dropdown bell-menu">
        <header><strong>Unread notifications</strong><span className="muted">{unread}</span></header>
        {rows.length ? <ul>{rows.map((n) => <li key={n.id}><button onClick={() => { setOpen(false); navigate(n.link || '/notifications') }}><span className={`lamp ${LAMP[n.priority] ?? ''}`} aria-hidden /><strong>{n.title}</strong><small>{n.body ? `${n.body.slice(0, 90)}. ` : ''}{fmtAgo(n.created_at)}</small></button></li>)}</ul>
          : <div className="state">You have read everything.</div>}
        <footer><Link to="/notifications">All notifications</Link></footer>
      </div>}
    </div>
  )
}

function Account({ me, prefs, signOut }: { me: ReturnType<typeof useAuth>['me']; prefs: ReturnType<typeof usePrefs>; signOut: ReturnType<typeof useAuth>['signOut'] }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null), navigate = useNavigate()
  useDismiss(ref, open, () => setOpen(false))
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="user-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Your account and display"><span className="avatar">{(me?.full_name || me?.email || '?').slice(0, 1).toUpperCase()}</span></button>
      {open && <div className="dropdown">
        <div className="dropdown-head"><strong>{me?.full_name || me?.email}</strong><small>{me?.email}</small><small>{me?.role_name}</small></div>
        <div className="menu-set"><span>Theme</span><Seg label="Theme" value={prefs.theme} onChange={prefs.setTheme} options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'Auto']]} /></div>
        <div className="menu-set"><span>Rows</span><Seg label="Rows" value={prefs.density} onChange={prefs.setDensity} options={[['comfortable', 'Roomy'], ['compact', 'Compact']]} /></div>
        <div className="menu-sep" />
        <button className="mi" onClick={() => { setOpen(false); navigate('/settings?tab=account') }}><UserRound size={16} />My account</button>
        <button className="mi" onClick={() => signOut('Signed out.')}><LogOut size={16} />Sign out</button>
        <button className="mi" onClick={() => signOut('Signed out on all devices.', true)}><LogOut size={16} />Sign out everywhere</button>
      </div>}
    </div>
  )
}
