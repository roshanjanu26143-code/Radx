import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ChevronRight, GraduationCap, LogOut, Menu, Moon, Sun, X, type LucideIcon } from 'lucide-react'
import { ConfirmDialog } from '../../components/AppUI'
import { groupLabel, pageLabel } from './labels'
import WorkspaceSearch from './WorkspaceSearch'
import './navigation.css'

export type NavGroup = { label: string; icon: LucideIcon; children: string[] }
export type NavPerson = { id: string; type: string; name: string; details: Record<string, string> }

const SIDEBAR_KEY = 'radx-sidebar-width'
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 280
const clampWidth = (width: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, width))
/** Modules offered first in the phone's bottom bar; the rest sit under More. */
const PHONE_GROUPS = ['Overview', 'Academic', 'Peoples', 'Finance']
const PHONE_SLOTS = 4

/**
 * App frame: one left menu, top bar with search, breadcrumbs, and a bottom bar on phones.
 * `groups` must already be limited to what the signed-in role may open.
 */
export default function AppShell({ groups, activeGroup, activePage, onNavigate, people, onOpenPerson, schoolName, schoolId, academicYear, userRole, theme, onToggleTheme, onSignOut, children }: {
  groups: NavGroup[]
  activeGroup: string
  activePage: string
  onNavigate: (group: string, page: string) => void
  people: NavPerson[]
  onOpenPerson: (person: NavPerson) => void
  schoolName: string
  schoolId: string
  academicYear: string
  userRole: string
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  onSignOut: () => void
  children: ReactNode
}) {
  const [width, setWidth] = useState(() => { const saved = Number(localStorage.getItem(SIDEBAR_KEY)); return saved >= SIDEBAR_MIN && saved <= SIDEBAR_MAX ? saved : 240 })
  const [resizing, setResizing] = useState(false)
  // null follows the open page; '' means the user folded every group.
  const [expanded, setExpanded] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const menuRef = useRef<HTMLElement>(null)
  const chipsRef = useRef<HTMLElement>(null)

  useEffect(() => { localStorage.setItem(SIDEBAR_KEY, String(width)) }, [width])
  useEffect(() => {
    setExpanded(null)
    setMoreOpen(false)
    window.scrollTo(0, 0)
    menuRef.current?.querySelector('li [aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
    const chips = chipsRef.current, chip = chips?.querySelector<HTMLElement>('[aria-current="page"]')
    if (chips && chip) chips.scrollLeft = chip.offsetLeft - chips.offsetLeft - 60
  }, [activeGroup, activePage])

  const current = groups.find(group => group.label === activeGroup)
  const openGroup = expanded ?? activeGroup
  const mainGroups = groups.filter(group => group.label !== 'Settings' && group.label !== 'RADX Support')
  const support = groups.find(group => group.label === 'RADX Support')
  const settings = groups.find(group => group.label === 'Settings')
  const phoneGroups = mainGroups.length <= PHONE_SLOTS ? mainGroups : mainGroups.filter(group => PHONE_GROUPS.includes(group.label))
  const initials = (schoolName || 'School').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase()
  const askSignOut = () => { setMoreOpen(false); setSignOutOpen(true) }

  const startResize = (event: PointerEvent<HTMLDivElement>) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setResizing(true) }
  const resizeWithKeys = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    setWidth(value => clampWidth(value + (event.key === 'ArrowRight' ? 12 : -12)))
  }

  const menuItem = (group: NavGroup) => {
    const Icon = group.icon
    const isActive = group.label === activeGroup
    const hasPages = group.children.length > 1
    const isOpen = hasPages && openGroup === group.label
    return <div className="nx-group" key={group.label}>
      <button type="button" className={'nx-item' + (isActive ? ' on' : '') + (isOpen ? ' open' : '')} title={groupLabel(group.label)}
        aria-current={isActive && !hasPages ? 'page' : undefined} aria-expanded={hasPages ? isOpen : undefined}
        onClick={() => {
          if (isOpen) setExpanded('')
          else if (isActive) setExpanded(null)
          else onNavigate(group.label, group.children[0])
        }}>
        <Icon size={20}/><span>{groupLabel(group.label)}</span>{hasPages && <ChevronRight className="nx-chevron" size={16}/>}
      </button>
      {isOpen && <ul>{group.children.map(page => <li key={page}>
        <button type="button" className={isActive && page === activePage ? 'on' : ''} aria-current={isActive && page === activePage ? 'page' : undefined} onClick={() => onNavigate(group.label, page)}>{pageLabel(group.label, page)}</button>
      </li>)}</ul>}
    </div>
  }
  const pageChips = (group: NavGroup) => group.children.map(page => {
    const isActive = group.label === activeGroup && page === activePage
    return <button key={page} type="button" className={'nx-chip' + (isActive ? ' on' : '')} aria-current={isActive ? 'page' : undefined} onClick={() => { setMoreOpen(false); onNavigate(group.label, page) }}>{pageLabel(group.label, page)}</button>
  })

  return <div className={'app-shell vertical-app-shell nx-shell' + (resizing ? ' sidebar-is-resizing' : '')} style={{ '--nx-sidebar': width + 'px' } as CSSProperties}>
    <aside className="nx-sidebar">
      <div className="nx-brand"><div className="brand-mark"><GraduationCap size={22}/></div><div className="nx-brand-text"><b>AI <span>Acadamix</span></b><small>Powered by RADX</small></div></div>
      <nav className="nx-menu" aria-label="Main" ref={menuRef}>{mainGroups.map(menuItem)}{settings && <><hr/>{menuItem(settings)}</>}</nav>
      <div className="nx-foot"><button type="button" className="nx-item" title="Sign out" onClick={askSignOut}><LogOut size={20}/><span>Sign out</span></button>{support && menuItem(support)}</div>
      <div className="nx-resize" role="separator" aria-label="Resize menu" aria-orientation="vertical" aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={width} tabIndex={0} title="Drag to resize the menu"
        onPointerDown={startResize} onPointerMove={event => { if (resizing) setWidth(clampWidth(event.clientX)) }} onPointerUp={() => setResizing(false)} onPointerCancel={() => setResizing(false)} onKeyDown={resizeWithKeys}/>
    </aside>

    <main className="main-area vertical-main-area">
      <header className="nx-top">
        <div className="nx-school"><span className="nx-avatar nx-logo" aria-hidden="true">{initials}</span><div><b>{schoolName || 'School workspace'}</b><small>{schoolId} · {academicYear}</small></div></div>
        <WorkspaceSearch groups={groups} people={people} onNavigate={onNavigate} onOpenPerson={onOpenPerson} shortcut/>
        <div className="nx-actions">
          <button type="button" className="nx-icon" onClick={onToggleTheme} aria-label={theme === 'light' ? 'Use dark theme' : 'Use light theme'} title={theme === 'light' ? 'Dark theme' : 'Light theme'}>{theme === 'light' ? <Moon size={19}/> : <Sun size={19}/>}</button>
          <div className="nx-profile"><span className="nx-avatar" aria-hidden="true">{userRole.slice(0, 1)}</span><b>{userRole}</b></div>
        </div>
      </header>
      <div className="page-content vertical-page-content">
        {current && current.children.length > 1 && <>
          <nav className="nx-crumbs" aria-label="Breadcrumb"><button type="button" onClick={() => onNavigate(current.label, current.children[0])}>{groupLabel(current.label)}</button><ChevronRight size={14} aria-hidden="true"/><span aria-current="page">{pageLabel(current.label, activePage)}</span></nav>
          <nav className="nx-chips" aria-label={groupLabel(current.label) + ' pages'} ref={chipsRef}>{pageChips(current)}</nav>
        </>}
        {children}
      </div>
    </main>

    <nav className="nx-bottom" aria-label="Main">
      {phoneGroups.map(group => { const Icon = group.icon; return <button key={group.label} type="button" className={group.label === activeGroup ? 'on' : ''} aria-current={group.label === activeGroup ? 'true' : undefined} onClick={() => { if (group.label !== activeGroup) onNavigate(group.label, group.children[0]) }}><Icon size={21}/>{groupLabel(group.label)}</button> })}
      <button type="button" aria-haspopup="dialog" className={current && !phoneGroups.includes(current) ? 'on' : ''} onClick={() => setMoreOpen(true)}><Menu size={21}/>More</button>
    </nav>
    {moreOpen && <MoreSheet onClose={() => setMoreOpen(false)}>
      <p className="nx-sheet-school">{schoolId} · {academicYear} · {userRole}</p>
      <WorkspaceSearch groups={groups} people={people} onNavigate={(group, page) => { setMoreOpen(false); onNavigate(group, page) }} onOpenPerson={person => { setMoreOpen(false); onOpenPerson(person) }}/>
      {groups.map(group => { const Icon = group.icon; return <section key={group.label}><h3><Icon size={17}/>{groupLabel(group.label)}</h3><div>{pageChips(group)}</div></section> })}
      <button type="button" className="nx-item" onClick={askSignOut}><LogOut size={20}/><span>Sign out</span></button>
    </MoreSheet>}
    <ConfirmDialog open={signOutOpen} title="Sign out?" message="You will need your School ID, email and password to come back in." confirmLabel="Sign out" destructive={false} icon={<LogOut size={23}/>} onConfirm={onSignOut} onCancel={() => setSignOutOpen(false)}/>
  </div>
}

function MoreSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = ref.current; if (dialog && !dialog.open) dialog.showModal() }, [])
  return <dialog ref={ref} className="nx-sheet" aria-label="All pages" onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="nx-sheet-body">
      <header><h2>All pages</h2><button type="button" className="nx-icon" onClick={onClose} aria-label="Close" autoFocus><X size={20}/></button></header>
      {children}
    </div>
  </dialog>
}
