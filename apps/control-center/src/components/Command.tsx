import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, CornerDownLeft, Inbox, LogOut, Moon, Search, Sun } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { useWindowKeys } from '../lib/focus'
import type { Area } from '../lib/nav'
import { recentPaths, type Theme } from '../lib/prefs'

type Row = { id: string; group: string; label: string; hint: string; icon: typeof Search; run: () => void }

/** Search and jump: pages, schools, requests and a few actions. Opened with Ctrl K or the slash key. */
export function Command({ areas, onClose, setTheme }: { areas: Area[]; onClose: () => void; setTheme: (t: Theme) => void }) {
  const { can, signOut } = useAuth()
  const navigate = useNavigate(), box = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState(''), [at, setAt] = useState(0)
  const [schools, setSchools] = useState<{ school_id: string; school_name: string; city: string }[] | null>(null)
  const [requests, setRequests] = useState<{ id: string; request_no: string; title: string }[] | null>(null)
  useWindowKeys(box, onClose)
  useEffect(() => {
    if (can('schools.read')) api('schools.list').then(setSchools).catch(() => setSchools([])); else setSchools([])
    if (can('requests.read')) api('requests.list', {}).then((r) => setRequests(r.rows)).catch(() => setRequests([])); else setRequests([])
  }, [can])

  const rows = useMemo(() => {
    const go = (to: string) => () => { navigate(to); onClose() }
    const pages: Row[] = areas.flatMap((a) => a.items.map((n) => ({ id: n.to, group: 'Pages', label: n.label, hint: a.title, icon: n.icon, run: go(n.to) })))
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean), hit = (...t: (string | null)[]) => { const s = t.join(' ').toLowerCase(); return words.every((w) => s.includes(w)) }
    const actions: Row[] = [
      { id: 'light', group: 'Actions', label: 'Use the light theme', hint: '', icon: Sun, run: () => { setTheme('light'); onClose() } },
      { id: 'dark', group: 'Actions', label: 'Use the dark theme', hint: '', icon: Moon, run: () => { setTheme('dark'); onClose() } },
      { id: 'out', group: 'Actions', label: 'Sign out', hint: '', icon: LogOut, run: () => { onClose(); void signOut('Signed out.') } },
    ]
    if (!words.length) {
      const recent = recentPaths().slice(1).map((p) => pages.find((x) => x.id === p)).filter((x): x is Row => Boolean(x)).map((x) => ({ ...x, group: 'Opened recently' }))
      return [...recent, ...pages.filter((x) => !recent.some((r) => r.id === x.id)), ...actions]
    }
    return [
      ...pages.filter((x) => hit(x.label, x.hint)).slice(0, 8),
      ...(schools ?? []).filter((x) => hit(x.school_name, x.school_id, x.city)).slice(0, 7).map((x): Row => ({ id: `s-${x.school_id}`, group: 'Schools', label: x.school_name, hint: [x.city, x.school_id].filter(Boolean).join(', '), icon: Building2, run: go(`/p/acadamix/schools/${x.school_id}`) })),
      ...(requests ?? []).filter((x) => hit(x.request_no, x.title)).slice(0, 5).map((x): Row => ({ id: `r-${x.id}`, group: 'Requests', label: x.title, hint: x.request_no, icon: Inbox, run: go(`/p/acadamix/requests/${x.id}`) })),
      ...actions.filter((x) => hit(x.label)),
    ]
  }, [q, areas, schools, requests, navigate, onClose, setTheme, signOut])
  const cur = Math.min(at, rows.length - 1)
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }) }, [cur, q])

  return (
    <div className="cmd-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cmd" role="dialog" aria-modal="true" aria-label="Search" ref={box}>
        <div className="cmd-in"><Search size={19} aria-hidden />
          <input autoFocus value={q} placeholder="Find a page, school or request" role="combobox" aria-expanded aria-controls="cmd-list" aria-activedescendant={cur >= 0 ? `cmd-${cur}` : undefined} aria-label="Search"
            onChange={(e) => { setQ(e.target.value); setAt(0) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt((cur + 1) % Math.max(1, rows.length)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setAt((cur - 1 + rows.length) % Math.max(1, rows.length)) }
              if (e.key === 'Enter') { e.preventDefault(); rows[cur]?.run() }
            }} />
          <button className="btn btn-xs" onClick={onClose}>Close</button></div>
        <div className="cmd-list" id="cmd-list" role="listbox" aria-label="Results" ref={list}>
          {rows.map((r, i) => <div key={r.id} role="presentation">
            {rows[i - 1]?.group !== r.group && <h3 role="presentation">{r.group}</h3>}
            <button id={`cmd-${i}`} role="option" aria-selected={i === cur} tabIndex={-1} className={`cmd-row ${i === cur ? 'on' : ''}`} onMouseMove={() => { if (i !== cur) setAt(i) }} onClick={r.run}>
              <r.icon size={17} aria-hidden /><span>{r.label}</span><small>{r.hint}</small>{i === cur && <CornerDownLeft size={14} aria-hidden />}</button></div>)}
          {!rows.length && <div className="state"><strong>{schools === null || requests === null ? 'Searching…' : `Nothing found for “${q.trim()}”`}</strong><span>Try a school name, its city, a request number or the name of a page.</span></div>}
        </div>
        <div className="cmd-foot"><span><kbd>↑ ↓</kbd>Choose</span><span><kbd>Enter</kbd>Open</span><span><kbd>Esc</kbd>Close</span></div>
      </div>
    </div>
  )
}
