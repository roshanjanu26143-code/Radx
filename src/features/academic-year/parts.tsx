import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { ProgressBar } from '../../components/AppUI'
import { supabase } from '../../lib/supabase'
import { className } from '../exams/shared'
import { PersonPhoto } from '../peoples/photos'
import { call, usePasswordWindow } from './api'
import type { Step } from './archive'

export type Props = { schoolId: string; notify: (message: string) => void; go: (tab: Tab) => void; open: (group: string, page: string) => void; changed: (standards?: unknown) => void }
export const TABS = ['Overview', 'Academic Year Setup', 'Data Backup & Download', 'Student Promotion', 'Higher Secondary Selection', 'New Year Setup', 'Archived Years', 'Audit History'] as const
export type Tab = typeof TABS[number]

export const when = (t: string) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
export const count = (n: number, one: string, many = one + 's') => n.toLocaleString('en-IN') + ' ' + (n === 1 ? one : many)
export const money = (n: number) => 'Rs. ' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })

/** Reads one thing and keeps the newest answer. */
export function useLoad<T>(schoolId: string, name: string, args: Record<string, unknown> = {}, on = true) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(on), key = JSON.stringify(args), turn = useRef(0)
  const reload = useCallback(async () => { if (!on) return; const mine = ++turn.current; setLoading(true); try { const d = await call<T>(schoolId, name, JSON.parse(key)); if (mine === turn.current) { setData(d); setError('') } } catch (e) { if (mine === turn.current) setError((e as Error).message) } finally { if (mine === turn.current) setLoading(false) } }, [schoolId, name, key, on])
  useEffect(() => { void reload(); const t = turn; return () => { t.current++ } }, [reload])
  return { data, error, loading, reload }
}
/** The search runs when typing pauses. */
export function useSlow(value: string) { const [v, setV] = useState(value); useEffect(() => { const t = window.setTimeout(() => setV(value), 300); return () => window.clearTimeout(t) }, [value]); return v }

export const Problem = ({ text, retry }: { text: string; retry?: () => void }) => text ? <p className="pg-note is-error" role="alert">{text} {retry && <button type="button" className="pg-view" onClick={retry}>Try again</button>}</p> : null
export const Loading = ({ text = 'Loading…' }: { text?: string }) => <div className="pg-empty" role="status">{text}</div>
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="pg-empty"><b>{title}</b>{children}</div>
export const Who = ({ name, photo, more }: { name: string; photo: string | null; more?: string }) => <span className="pg-row"><PersonPhoto name={name} path={photo} size={34}/><span><b>{name}</b>{more && <small>{more}</small>}</span></span>
export const cls = (standard: string, section?: string | null) => standard ? className(standard, section || '') : '—'
export const Working = ({ step }: { step: Step }) => <div className="ay-working" role="status"><span>{step.label}{step.of > 1 ? ', ' + step.at.toLocaleString('en-IN') + ' of ' + step.of.toLocaleString('en-IN') : ''}</span><ProgressBar value={step.of ? step.at * 100 / step.of : 0} label={step.label}/></div>

export const PAGE = 50
export function Pager({ total, offset, onChange }: { total: number; offset: number; onChange: (n: number) => void }) {
  return total <= PAGE ? null : <div className="ay-pager"><span>{(offset + 1).toLocaleString('en-IN')} to {Math.min(offset + PAGE, total).toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}</span><button type="button" className="pg-view" disabled={!offset} onClick={() => onChange(Math.max(0, offset - PAGE))}>Previous</button><button type="button" className="pg-view" disabled={offset + PAGE >= total} onClick={() => onChange(offset + PAGE)}>Next</button></div>
}

/** A window with one form. It stays open and shows the reason when something fails. `locked` keeps it open while work runs or a secret is on screen. */
export function Dialog({ title, save, saveLabel, danger, off, wide, locked, busyLabel = 'Working…', cancel = 'Cancel', onClose, children }: { title: string; save?: (f: Record<string, string>, form: HTMLFormElement) => Promise<unknown>; saveLabel?: string; danger?: boolean; off?: boolean; wide?: boolean; locked?: boolean; busyLabel?: string; cancel?: string; onClose: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), box = useRef<HTMLFormElement>(null), shut = useRef(onClose), live = useRef(true); shut.current = () => { if (!busy && !locked) onClose() }
  useEffect(() => {
    live.current = true; const before = document.activeElement as HTMLElement | null; (box.current?.querySelector<HTMLElement>('.ay-body :is(input,select,textarea):not([type=checkbox]):not([type=radio]):not([type=file])') || box.current?.querySelector<HTMLElement>('footer button'))?.focus()
    const key = (e: KeyboardEvent) => {
      const all = [...document.querySelectorAll('.ay-dialog')]; if (all[all.length - 1] !== box.current) return
      if (e.key === 'Escape') { e.preventDefault(); shut.current(); return }
      if (e.key !== 'Tab' || !box.current) return
      const f = [...box.current.querySelectorAll<HTMLElement>('input,select,textarea,button,a[href]')].filter(x => !(x as HTMLButtonElement).disabled), last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); last?.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); f[0]?.focus() }
    }
    document.addEventListener('keydown', key); return () => { live.current = false; document.removeEventListener('keydown', key); before?.focus?.() }
  }, [])
  const submit = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); e.stopPropagation(); if (!save) return; const form = e.currentTarget; setBusy(true); setError(''); try { await save(Object.fromEntries(new FormData(form)) as Record<string, string>, form); if (live.current) onClose() } catch (x) { if (live.current) { setError((x as Error).message); setBusy(false) } } }
  return createPortal(<div className="ay-back" onMouseDown={e => { if (e.target === e.currentTarget) shut.current() }}><form ref={box} className={'ay-dialog' + (wide ? ' is-wide' : '')} role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
    <header><h3>{title}</h3>{!locked && <button type="button" className="fp-close" aria-label="Close" disabled={busy} onClick={onClose}><X size={18}/></button>}</header>
    <div className="ay-body">{children}<Problem text={error}/></div>
    {(save || !locked) && <footer className="pg-actions">{save && <button className={danger ? 'secondary-action ay-danger' : 'primary-action'} disabled={busy || off}>{busy ? busyLabel : saveLabel}</button>}{!locked && <button type="button" className="secondary-action" disabled={busy} onClick={onClose}>{cancel}</button>}</footer>}</form></div>, document.body)
}

/** Asks for the password before a sensitive step. The password goes only to the sign-in service. */
export function PasswordGate() {
  const [win, setWin] = useState<{ done: (ok: boolean) => void } | null>(null)
  useEffect(() => { usePasswordWindow(() => new Promise(done => setWin({ done }))); return () => usePasswordWindow(null) }, [])
  if (!win) return null
  const end = (ok: boolean) => { win.done(ok); setWin(null) }
  return <Dialog title="Confirm that it is you" saveLabel="Confirm" busyLabel="Checking…" onClose={() => end(false)} save={async f => {
    const { data } = await supabase.auth.getUser(), email = data.user?.email; if (!email) throw new Error('Your session has ended. Sign in again.')
    const { error } = await supabase.auth.signInWithPassword({ email, password: f.password }); if (error) throw new Error(/invalid/i.test(error.message) ? 'The password is not correct.' : error.message)
    win.done(true)
  }}><p className="ay-text">This step is sensitive. Enter the password you use to sign in. It is asked again after 30 minutes.</p><label className="pg-field">Password<input className="pg-input" name="password" type="password" autoComplete="current-password" required/></label></Dialog>
}
