import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, GraduationCap, Moon, Smartphone, Sun, TriangleAlert } from 'lucide-react'
import { store } from './api'
import { clock, nextStop, type School, type Trip } from './types'

export type Theme = 'auto' | 'light' | 'dark'
const THEME = 'transport-theme'
const night = matchMedia('(prefers-color-scheme: dark)')
export const theme = () => store.get<Theme>(THEME) || 'auto'
export const setTheme = (t: Theme) => { store.set(THEME, t); applyTheme() }
export function applyTheme() {
  const t = store.get<Theme>(THEME) || 'auto', dark = t === 'dark' || (t === 'auto' && night.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}
night.addEventListener('change', applyTheme)
export function ThemeChoice() {
  const [t, set] = useState<Theme>(store.get<Theme>(THEME) || 'auto')
  return <div className="seg" role="radiogroup" aria-label="Appearance">
    {([['auto', 'Phone', Smartphone], ['light', 'Light', Sun], ['dark', 'Dark', Moon]] as const).map(([k, label, Icon]) => <button key={k} role="radio" aria-checked={t === k} onClick={() => { set(k); setTheme(k) }}><Icon size={18} aria-hidden/>{label}</button>)}
  </div>
}

export function Crest({ school, sub }: { school: School; sub?: ReactNode }) {
  const [broken, setBroken] = useState(false)
  return <div className="crest">{school.logo && !broken ? <img src={school.logo} alt="" onError={() => setBroken(true)}/> : <i aria-hidden>{school.name.slice(0, 1).toUpperCase()}</i>}<span>{school.name}{sub && <><br/><span className="soft small" style={{ fontWeight: 500 }}>{sub}</span></>}</span></div>
}
export const Problem = ({ children }: { children: ReactNode }) => children ? <div className="note bad" role="alert"><TriangleAlert size={21} aria-hidden/><div>{children}</div></div> : null
export const Loading = ({ label }: { label: string }) => <div className="center" role="status"><span className="spin"/><p className="soft">{label}</p></div>

/** The present time on the server, redrawn every few seconds. Phones with a wrong clock still show right waiting times. */
let skew = 0
export const setServerNow = (iso: string) => { skew = Date.parse(iso) - Date.now() }
export const serverNow = () => Date.now() + skew
export function useNow(every = 5000) {
  const [now, set] = useState(serverNow)
  useEffect(() => { const t = setInterval(() => set(serverNow()), every); return () => clearInterval(t) }, [every])
  return Math.max(now, serverNow() - every)
}
export function useOnline() {
  const [on, set] = useState(navigator.onLine)
  useEffect(() => { const f = () => set(navigator.onLine); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f) } }, [])
  return on
}

/** The stops of a trip as one line: reached, next and still to come. */
export function RouteLine({ trip, mine }: { trip: Trip; mine?: string | null }) {
  const next = trip.status === 'running' ? nextStop(trip) : null
  return <ol className="line">{trip.stops.map(s => {
    const done = !!s.arrived_at || s.passed, state = done ? 'done' : s === next ? 'next' : ''
    return <li key={s.key} className={state} aria-current={s === next ? 'step' : undefined}>
      <span className="pin">{s.arrived_at ? <Check size={15} strokeWidth={4} aria-hidden/> : s.key === 'school' ? <GraduationCap size={14} aria-hidden/> : null}</span>
      <span><b>{s.name}</b>{s.key === mine && <span className="mine">Your stop</span>}
        <span className="sr">{done ? 'reached' : s === next ? 'next stop' : 'to come'}</span></span>
      <time className="num">{s.arrived_at ? clock(s.arrived_at) : s.passed ? <span className="soft small">Not recorded</span> : trip.status === 'completed' ? <span className="soft small">Not reached</span> : s.eta ? <>{clock(s.eta)}<br/><span className="soft small" style={{ fontWeight: 500 }}>expected</span></> : s.planned_at ? <span className="soft">{clock(s.planned_at)}<br/><span className="small" style={{ fontWeight: 500 }}>timetable</span></span> : null}</time>
    </li>
  })}</ol>
}

export function Dialog({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close() }, [open])
  return <dialog ref={ref} aria-label={label} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose() }}>{open && children}</dialog>
}

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let install: InstallEvent | null = null; const waiting = new Set<() => void>()
addEventListener('beforeinstallprompt', e => { e.preventDefault(); install = e as InstallEvent; waiting.forEach(f => f()) })
addEventListener('appinstalled', () => { install = null; waiting.forEach(f => f()) })
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
/** How this phone can install the app: a function that asks, 'share' for the Share menu of an iPhone, or null. */
export function useInstall(): (() => Promise<void>) | 'share' | null {
  const [, draw] = useState(0)
  useEffect(() => { const f = () => draw(n => n + 1); waiting.add(f); return () => { waiting.delete(f) } }, [])
  if (isInstalled()) return null
  return install ? async () => { const e = install!; await e.prompt(); await e.userChoice; install = null; waiting.forEach(f => f()) } : isApple() ? 'share' : null
}
/** Offers the browser's own install prompt, or says how to do it where the browser has none. */
export function Install({ name }: { name: string }) {
  const how = useInstall()
  if (typeof how === 'function') return <button className="btn quiet wide" onClick={() => void how()}><Smartphone size={20} aria-hidden/>Install {name}</button>
  if (how === 'share') return <div className="note"><Smartphone size={21} aria-hidden/><div>To install {name}, open the Share menu in Safari and choose <b>Add to Home Screen</b>.</div></div>
  return null
}
export function registerWorker(scope: string) { if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/transport-sw.js', { scope }).catch(() => undefined) }
