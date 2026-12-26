import { useEffect, useRef, useState } from 'react'
import Backups from './Backups'
import Groups from './Groups'
import { Archived, History } from './History'
import NewYear from './NewYear'
import Overview from './Overview'
import { PasswordGate, TABS, type Props, type Tab } from './parts'
import Promotion from './Promotion'
import Setup from './Setup'
import './academic-year.css'

const PAGES = { 'Overview': Overview, 'Academic Year Setup': Setup, 'Data Backup & Download': Backups, 'Student Promotion': Promotion, 'Higher Secondary Selection': Groups, 'New Year Setup': NewYear, 'Archived Years': Archived, 'Audit History': History } satisfies Record<Tab, (p: Props) => unknown>
const read = (): Tab => { const t = new URLSearchParams(window.location.search).get('year_tab'); return TABS.find(x => x === t) || 'Overview' }

export default function AcademicYear({ schoolId, notify, open, changed }: Omit<Props, 'go'>) {
  const [tab, setTab] = useState<Tab>(read), bar = useRef<HTMLDivElement>(null), Page = PAGES[tab]
  // the tab is part of the address, so a reload and the Back button keep it
  const write = (t: Tab | null) => { const u = new URL(window.location.href); if (t) u.searchParams.set('year_tab', t); else u.searchParams.delete('year_tab'); return u }
  const go = (t: Tab) => { if (t !== tab) window.history.pushState(window.history.state, '', write(t)); setTab(t) }
  useEffect(() => { const back = () => setTab(read()); window.addEventListener('popstate', back); window.addEventListener('radx-year-tab', back); return () => { window.removeEventListener('popstate', back); window.removeEventListener('radx-year-tab', back); window.history.replaceState(window.history.state, '', write(null)) } }, [])
  useEffect(() => { bar.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [tab])
  const key = (e: React.KeyboardEvent) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); const t = TABS[(TABS.indexOf(tab) + d + TABS.length) % TABS.length]; go(t); requestAnimationFrame(() => bar.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus()) }
  return <div className="ay"><h1 className="ay-title">Academic Year Management</h1><div ref={bar} className="pg-tabs" role="tablist" aria-label="Academic Year Management" onKeyDown={key}>{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={t === tab} tabIndex={t === tab ? 0 : -1} onClick={() => go(t)}>{t}</button>)}</div><Page key={tab} schoolId={schoolId} notify={notify} go={go} open={open} changed={changed}/><PasswordGate/></div>
}
