import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleCheck, CloudDownload, Info, ShieldAlert, Sparkles, TriangleAlert, X } from 'lucide-react'
import './update.css'
import { notice, overdue, type Offer } from './reminders'
import { closeResult, dontAsk, finish, prepare, remindLater, useForNow, useUpdate, type Reason } from './update'
import { VERSION } from './version'

type Say = (text: string, values?: Record<string, string | number>) => string
const plain: Say = (s, v) => v ? s.replace(/\{(\w+)\}/g, (m, k: string) => k in v ? String(v[k]) : m) : s
const GROUPS: Record<string, string> = { features: 'New features', improvements: 'Improvements', fixes: 'Problems solved', security: 'Security', performance: 'Speed', breaking: 'Please note' }
const TYPES: Record<Offer['type'], string> = { optional: 'Optional update', recommended: 'Recommended update', critical: 'Critical security update' }
const WHY: Record<Reason, string> = {
  offline: 'The connection was lost while the update was loading.', damaged: 'A file of the update did not arrive correctly, so it was not used.', gone: 'This update is not offered any more, or the service did not answer.',
  start: 'The new version did not start on this phone, so the earlier one was put back.', page: 'The new version did not open, so the earlier one stays.',
}
const day = (at: string) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function Sheet({ label, close, must, children }: { label: string; close?: () => void; must?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close() }, [])
  return <dialog ref={ref} aria-label={label} className="upd-sheet" onCancel={e => { if (must) e.preventDefault(); else close?.() }} onClick={e => { if (e.target === ref.current) close?.() }}>{children}</dialog>
}
function Notes({ o, t }: { o: Offer; t: Say }) {
  return <>{Object.entries(GROUPS).map(([k, name]) => { const l = o.notes.filter(n => n.category === k); return l.length > 0 && <section key={k}><h3>{t(name)}</h3><ul>{l.map((n, i) => <li key={i}>{n.body}</li>)}</ul></section> })}</>
}

/** The notice of a new version, for both phone apps.
 *  quiet: nothing would be disturbed by starting again now. A bus on its trip is never quiet, and then nothing is shown either.
 *  auto: the app belongs to a device and not to a person, so a due update starts by itself at a quiet moment. */
export default function UpdateNotice({ t = plain, quiet, auto = false }: { t?: Say; quiet: () => boolean; auto?: boolean }) {
  const u = useUpdate(), o = u.offer, [reading, setReading] = useState(false), [, tick] = useState(0), calm = useRef(quiet); calm.current = quiet
  const now = Date.now(), free = quiet(), resting = !!u.memory?.until && u.memory.until > now
  const own = !!o && (o.replace || (auto && overdue(o, now)))
  // the clock moves reminders and deadlines on, and looks again for a quiet moment
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), u.step === 'ready' ? 1500 : 20_000); return () => clearInterval(i) }, [u.step])
  useEffect(() => { if (own && o && free && !resting && navigator.onLine && (u.step === 'idle' || u.step === 'failed' || u.step === 'done')) void prepare(o) }, [own, o, free, resting, u.step])
  // what a person asked for follows at once; what happens by itself waits, in the parent's app, until the parent comes back to it
  useEffect(() => {
    if (u.step !== 'ready') return
    const go = () => { if (!document.hidden) void finish(() => calm.current()) }
    if (!own || auto) go(); else { document.addEventListener('visibilitychange', go); return () => document.removeEventListener('visibilitychange', go) }
  })
  useEffect(() => { if (u.step !== 'done') return; const i = setTimeout(closeResult, 15_000); return () => clearTimeout(i) }, [u.step])

  if (u.step === 'done') return free ? <aside className="upd" role="status"><div className="upd-head"><i className="good"><CircleCheck size={22} aria-hidden/></i><div><b>{t('Updated to version {v}', { v: VERSION })}</b><span>{u.title || t('Everything is ready.')}</span></div><button className="upd-x" aria-label={t('Close')} onClick={closeResult}><X size={20} aria-hidden/></button></div></aside> : null
  if (!o || (auto && !free) || (o.replace && u.step !== 'failed')) return null
  const what = u.step === 'idle' ? notice(o, u.memory, now) : 'ask', must = overdue(o, now) && !resting
  if (o.replace || what === 'none') return null
  const title = o.title || t('Version {v}', { v: o.version }), critical = o.type === 'critical', busy = u.step === 'loading' || u.step === 'ready' || u.step === 'switching'
  const top = <div className="upd-head"><i className={critical ? 'bad' : ''}>{critical ? <ShieldAlert size={22} aria-hidden/> : <Sparkles size={22} aria-hidden/>}</i><div><span className={'upd-type ' + o.type}>{t(TYPES[o.type])}</span><b>{title}</b><span>{t('Version {v}', { v: o.version })}{o.size > 0 && `, ${(o.size / 1048576).toFixed(1)} MB`}</span></div>
    {!critical && !busy && u.step === 'idle' && <button className="upd-x" aria-label={t('Do not show this again')} onClick={() => dontAsk(o)}><X size={20} aria-hidden/></button>}</div>
  const body = busy ? <div className="upd-run" role="status"><span>{u.step === 'loading' ? t('Loading and checking the update: {n}%', { n: u.percent }) : u.step === 'switching' ? t('Starting the new version') : t('The update is ready. It opens when you have finished typing.')}</span><progress max={100} value={u.step === 'loading' ? u.percent : 100}/><small>{t('You can keep using the app until it opens again.')}</small></div>
    : u.step === 'failed' ? <><p className="upd-bad" role="alert"><TriangleAlert size={20} aria-hidden/><span><b>{t('The update did not work')}</b>{t(WHY[u.error ?? 'offline'])} {t('Nothing was lost.')}</span></p>
      <div className="upd-buttons"><button className="btn" onClick={() => void prepare(o)}>{t('Try again')}</button><button className="btn quiet" onClick={() => overdue(o, now) ? useForNow(o) : remindLater(o)}>{overdue(o, now) ? t('Use the app for now') : t('Remind Me Later')}</button></div></>
    : <>{o.summary && <p>{o.summary}</p>}
      {critical && <p className="upd-due"><Info size={18} aria-hidden/>{must ? t('This update is needed to keep using the app safely.') : t('Please update before {at}. After that the app needs it.', { at: o.required_by ? day(o.required_by) : '' })}</p>}
      <p className="upd-soft">{t('It takes a few seconds and the app opens again by itself. Finish anything you are typing first.')}</p>
      <div className="upd-buttons"><button className="btn" onClick={() => void prepare(o)}><CloudDownload size={20} aria-hidden/>{t('Update Now')}</button>{!must && <button className="btn quiet" onClick={() => remindLater(o)}>{t('Remind Me Later')}</button>}</div>
      {o.notes.length > 0 && <button className="upd-link" onClick={() => setReading(true)}>{t('View Release Notes')}</button>}</>
  return <>{must && u.step !== 'failed' ? <Sheet key="must" must label={title}><div className="upd-in">{top}{body}</div></Sheet> : <aside className="upd" aria-label={t('App update')}>{top}{body}</aside>}
    {reading && <Sheet label={t('Release notes')} close={() => setReading(false)}><div className="upd-in upd-notes"><h2>{t("What's New")}</h2><p className="upd-soft">{title}, {t('Version {v}', { v: o.version })}</p>{o.summary && <p>{o.summary}</p>}<Notes o={o} t={t}/><button className="btn quiet" onClick={() => setReading(false)}>{t('Close')}</button></div></Sheet>}</>
}

/** The version in the settings, with the update for those who closed the notice. */
export function AppVersion({ t = plain }: { t?: Say }) {
  const { offer: o, step } = useUpdate(), open = !!o && !o.replace
  return <div className="upd-row"><span><b>{t('App version')}</b><small>{VERSION === 'original' ? t('First version') : VERSION}{open && `. ${t('Version {v} is ready.', { v: o.version })}`}</small></span>{open && <button className="btn quiet" disabled={step === 'loading' || step === 'switching' || step === 'ready'} onClick={() => void prepare(o)}>{t('Update Now')}</button>}</div>
}
