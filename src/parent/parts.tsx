import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, RefreshCw, TriangleAlert, WifiOff } from 'lucide-react'
import type { School } from '../transport2/shared/types'
import type { Child } from './data'
import { classOf, t } from './i18n'

/** Each child keeps one colour everywhere: by the place in the family, never by what is on the screen. */
const COLOURS = ['#FBBF24', '#9ED8CB', '#BFCBF5', '#F6B8A4', '#D8C6F0']
export const colourOf = (list: Child[], id: string) => COLOURS[Math.max(0, list.findIndex(c => c.id === id)) % COLOURS.length]
const initials = (n: string) => n.split(/\s+/).map(w => [...w][0]).slice(0, 2).join('').toUpperCase()

export function Photo({ child, colour, size = 72 }: { child: { name: string; photo: string | null }; colour: string; size?: number }) {
  const [broken, setBroken] = useState('')
  return child.photo && broken !== child.photo ? <img className="photo" style={{ width: size, height: size }} src={child.photo} alt="" onError={() => setBroken(child.photo!)}/> : <span className="photo" style={{ width: size, height: size, background: colour, fontSize: size * .36 }} aria-hidden>{initials(child.name)}</span>
}
export function Crest({ school, size = 44 }: { school: School; size?: number }) {
  const [broken, setBroken] = useState(false)
  return school.logo && !broken ? <img className="crest" style={{ width: size, height: size }} src={school.logo} alt="" onError={() => setBroken(true)}/> : <span className="crest" style={{ width: size, height: size, fontSize: size * .45 }} aria-hidden>{school.name.slice(0, 1).toUpperCase()}</span>
}
export const Problem = ({ children }: { children: ReactNode }) => children ? <div className="note bad" role="alert"><TriangleAlert size={20} aria-hidden/><div>{children}</div></div> : null
export const Spinner = ({ label }: { label: string }) => <div className="center" role="status"><span className="spin"/><p className="soft">{label}</p></div>
/** What is shown while something loads, or when it could not be loaded. */
export function Wait({ problem, offline, retry, shape = 'cards' }: { problem: string; offline: boolean; retry: () => void; shape?: 'cards' | 'map' }) {
  if (problem) return <div className="empty">{offline ? <WifiOff size={30} aria-hidden/> : <TriangleAlert size={30} aria-hidden/>}<b>{offline ? t('You are offline') : t('This could not be loaded')}</b><p>{t(problem)}</p><button className="btn quiet" onClick={retry}><RefreshCw size={18} aria-hidden/>{t('Try again')}</button></div>
  return <div className={'bones ' + shape} role="status" aria-label={t('Loading')}><i/><i/><i/></div>
}
export const Stale = ({ on }: { on: boolean }) => on ? <p className="offline" role="status"><WifiOff size={16} aria-hidden/>{t('You are offline. This is the last information received.')}</p> : null
export const Head = ({ title, back, label, children }: { title: string; back?: string; label?: string; children?: ReactNode }) => <header className="head">{back && <a className="round" href={back} aria-label={label || t('Back')}><ArrowLeft size={22} aria-hidden/></a>}<h1>{title}</h1>{children}</header>

/** Chooses a child on the Bus and Report screens. With one child there is nothing to choose. */
export function Children({ list, value, onChange }: { list: Child[]; value: string; onChange: (id: string) => void }) {
  if (list.length < 2) return null
  return <div className="kids" role="radiogroup" aria-label={t('Choose a child')}>{list.map(c => <button key={c.id} role="radio" aria-checked={c.id === value} onClick={() => onChange(c.id)}><Photo child={c} colour={colourOf(list, c.id)} size={34}/><span>{c.name}<small>{classOf(c)}</small></span></button>)}</div>
}
export function Switch({ on, set, label, text, disabled, busy }: { on: boolean; set: (v: boolean) => void; label: string; text?: string; disabled?: boolean; busy?: boolean }) {
  return <label className={'line-row switch-row' + (disabled ? ' off' : '')}><span><b>{label}</b>{text && <small>{text}</small>}</span><input type="checkbox" role="switch" className={'switch' + (busy ? ' busy' : '')} aria-busy={busy} checked={on} disabled={disabled} onChange={e => set(e.target.checked)}/></label>
}
/** A bar for one share of a whole. The number always stands next to it. */
export const Meter = ({ value, label, low }: { value: number; label: string; low?: boolean }) => <span className={'meter' + (low ? ' low' : '')} role="img" aria-label={label}><i style={{ width: Math.max(0, Math.min(100, value)) + '%' }}/></span>

export type Route = { page: 'home' | 'bus' | 'report' | 'account' | 'child' | 'group' | 'notices' | 'notice'; id: string }
const read = (): Route => { const [p, id = ''] = location.hash.slice(1).split('/'); return (['home', 'bus', 'report', 'account', 'child', 'group', 'notices', 'notice'].includes(p) ? { page: p, id: decodeURIComponent(id) } : { page: 'home', id: '' }) as Route }
export function useRoute() {
  const [route, set] = useState(read)
  useEffect(() => { const f = () => { set(read()); scrollTo(0, 0) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  return route
}
export const to = (page: Route['page'], id?: string) => '#' + page + (id ? '/' + encodeURIComponent(id) : '')
