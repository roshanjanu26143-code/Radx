import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownLeft, ArrowUpRight, BedDouble, Building2, CalendarCheck, Check, CircleAlert, ConciergeBell, IndianRupee, Settings2, UserRound, UtensilsCrossed, Wrench, X } from 'lucide-react'
import { PageHead } from '../common/DetailView'
import type { FilterField } from '../common/FilterPanel'
import { PersonPhoto } from '../peoples/photos'
import { className } from '../exams/shared'
import { fileLink, stamp, useAct, type Activity, type Alert, type Context } from './api'

export const Problem = ({ text, retry }: { text: string; retry?: () => void }) => text ? <p className="pg-note is-error" role="alert">{text} {retry && <button type="button" className="pg-view" onClick={retry}>Try again</button>}</p> : null
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="pg-empty"><b>{title}</b>{children}</div>
export const Waiting = ({ title, error, retry }: { title: string; error: string; retry: () => void }) => <section className="workspace-panel"><PageHead title={title}/>{error ? <Problem text={error} retry={retry}/> : <div className="pg-empty" role="status">Loading…</div>}</section>
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: (readonly [T, string, number?])[] }) {
  return <div className="pg-tabs" role="tablist">{items.map(([v, label, n]) => <button key={v} type="button" role="tab" aria-selected={value === v} onClick={() => onChange(v)}>{label}{!!n && <em className="hs-count">{n}</em>}</button>)}</div>
}
export const Person = ({ name, photo, standard, section, more }: { name: string; photo?: string | null; standard?: string; section?: string; more?: ReactNode }) => <span className="pg-row"><PersonPhoto name={name} path={photo} size={34}/><span className="hs-who"><b>{name}</b><small>{[standard && className(standard, section || '')].filter(Boolean).join('')}{more && <>{standard && ' · '}{more}</>}</small></span></span>

/** A small window for one decision. Escape and a click outside close it; the page behind stays as it was. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLElement>(null), close = useRef(onClose); close.current = onClose
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ;(box.current?.querySelector<HTMLElement>('.hs-dialog-body :is(input,select,textarea,button)') || box.current)?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return }
      if (e.key !== 'Tab' || !box.current) return
      const all = [...box.current.querySelectorAll<HTMLElement>('input,select,textarea,button,a[href]')].filter(x => !(x as HTMLButtonElement).disabled && x.offsetParent), first = all[0], last = all[all.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', key); return () => { document.removeEventListener('keydown', key); before?.focus?.() }
  }, [])
  return createPortal(<div className="hs-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><section ref={box} tabIndex={-1} className={'hs-dialog' + (wide ? ' is-wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
    <header><h3>{title}</h3><button type="button" className="fp-close" aria-label="Close" onClick={onClose}><X size={18}/></button></header><div className="hs-dialog-body">{children}</div></section></div>, document.body)
}
/** Asks before something is done, with a reason or note where one is needed. */
export function Ask({ title, text, confirm, danger, note, need = 0, check, onConfirm, onClose }: { title: string; text?: ReactNode; confirm: string; danger?: boolean; note?: string; need?: number; check?: string; onConfirm: (note: string, checked: boolean) => Promise<unknown>; onClose: () => void }) {
  const [value, setValue] = useState(''), [on, setOn] = useState(false), { busy, error, act } = useAct()
  const go = async (e: FormEvent) => { e.preventDefault(); if (await act(() => onConfirm(value.trim(), on))) onClose() }
  return <Dialog title={title} onClose={onClose}><form onSubmit={go}>{text && <p className="hs-text">{text}</p>}
    {note && <label className="pg-field">{note}<textarea className="pg-input" rows={3} maxLength={300} value={value} onChange={e => setValue(e.target.value)}/></label>}
    {check && <label className="pg-check hs-gap"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)}/> {check}</label>}
    <Problem text={error}/><div className="pg-actions"><button type="submit" className={danger ? 'secondary-action hs-danger' : 'primary-action'} disabled={busy || value.trim().length < need}>{busy ? 'Working…' : confirm}</button><button type="button" className="secondary-action" onClick={onClose}>Go back</button></div></form></Dialog>
}

/** Filter fields used by most pages. */
export const searchField = (value: string, onChange: (v: string) => void, label = 'Student, room or admission number'): FilterField => ({ key: 'q', label, type: 'search', value, onChange, placeholder: 'Search' })
export const pickField = (label: string, value: string, onChange: (v: string) => void, options: (string | { value: string; label: string })[]): FilterField => ({ key: label, label, value, onChange, options: [{ value: '', label: 'All' }, ...options] })
export const dateField = (label: string, value: string, onChange: (v: string) => void): FilterField => ({ key: label, label, type: 'date', value, onChange: v => { if (v) onChange(v) }, required: true })
export const buildingField = (ctx: Context, value: string, onChange: (v: string) => void) => pickField('Building', value, onChange, ctx.buildings.map(b => ({ value: b.id, label: b.name })))

/** Finds one student who lives in the hostel. */
export function ResidentPicker({ ctx, value, onChange, only }: { ctx: Context; value: string; onChange: (id: string) => void; only?: (id: string) => boolean }) {
  const [q, setQ] = useState(''), chosen = ctx.residents.find(r => r.id === value), room = new Map(ctx.rooms.map(r => [r.id, r.number]))
  if (chosen) return <div className="pg-field is-wide"><span>Student</span><div className="hs-chosen"><Person name={chosen.name} photo={chosen.photo} standard={chosen.standard} section={chosen.section} more={'Room ' + room.get(chosen.room_id)}/><button type="button" className="pg-view" onClick={() => { onChange(''); setQ('') }}>Change</button></div></div>
  const t = q.trim().toLowerCase(), found = t ? ctx.residents.filter(r => (!only || only(r.id)) && [r.name, r.admission_no, room.get(r.room_id) || ''].some(v => v.toLowerCase().includes(t))).slice(0, 8) : []
  return <div className="pg-field is-wide"><label className="pg-field">Student<input className="pg-input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Name, admission number or room"/></label>
    {t && <div className="hs-found">{found.length ? found.map(r => <button key={r.id} type="button" onClick={() => onChange(r.id)}><Person name={r.name} photo={r.photo} standard={r.standard} section={r.section} more={'Room ' + room.get(r.room_id)}/></button>) : <p>No hostel student matches.</p>}</div>}</div>
}

const TONE = { red: CircleAlert, amber: CircleAlert, blue: BedDouble }
export function Alerts({ items, pages, onPage, limit = 5 }: { items: Alert[]; pages: string[]; onPage: (page: string) => void; limit?: number }) {
  const [all, setAll] = useState(false), list = [...items].sort((a, b) => 'red amber blue'.split(' ').indexOf(a.tone) - 'red amber blue'.split(' ').indexOf(b.tone))
  if (!items.length) return <div className="hs-calm"><Check size={18}/> Nothing needs attention right now.</div>
  return <><ul className="hs-alerts">{(all ? list : list.slice(0, limit)).map((a, i) => { const Icon = TONE[a.tone]; return <li key={i} className={'is-' + a.tone}><Icon size={18}/><span><b>{a.title}</b><small>{a.text}</small></span>{pages.includes(a.page) && <button type="button" className="pg-view" onClick={() => onPage(a.page)}>Open</button>}</li> })}</ul>
    {list.length > limit && <button type="button" className="pg-view" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : 'Show all ' + list.length}</button>}</>
}
const ICON: [RegExp, typeof Check][] = [[/allocated|visitor_entry|returned/, ArrowDownLeft], [/vacated|departed|visitor_exit/, ArrowUpRight], [/payment|fee|charge|concession|expense/, IndianRupee], [/complaint/, Wrench], [/attendance|leave/, CalendarCheck], [/menu/, UtensilsCrossed], [/visitor/, ConciergeBell], [/room|building|transferred/, Building2], [/staff/, UserRound]]
export function Timeline({ items }: { items: Activity[] }) {
  const [shown, setShown] = useState(10)
  if (!items.length) return <Empty title="No activity yet">Allocations, attendance, leave and payments appear here.</Empty>
  return <><ol className="hs-time">{items.slice(0, shown).map((a, i) => { const Icon = ICON.find(([p]) => p.test(a.kind))?.[1] || Settings2; return <li key={i}><i><Icon size={15}/></i><span>{a.text}</span><time dateTime={a.at}>{stamp(a.at)}</time></li> })}</ol>{items.length > shown && <button type="button" className="pg-view" onClick={() => setShown(items.length)}>Show more</button>}</>
}

/** A private picture, opened with a link that ends after 15 minutes. */
export function Picture({ path, label }: { path: string; label: string }) {
  const [url, setUrl] = useState<string | null | undefined>()
  useEffect(() => { let live = true; void fileLink(path).catch(() => null).then(u => { if (live) setUrl(u) }); return () => { live = false } }, [path])
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="hs-picture" src={url} alt={label}/></a> : <p className="pg-hint">{url === null ? 'The picture could not be opened.' : 'Opening the picture…'}</p>
}

/* ---------- charts: one hue for size, numbers always written beside the marks ---------- */
export type Bar = { label: string; value: number; text: string; of?: number; hint?: string }
/** Lengths compared across. With `of`, the pale rest of the bar is what is still free. */
export function RowBars({ title, items, note }: { title: string; items: Bar[]; note?: string }) {
  const max = Math.max(1, ...items.map(i => i.of ?? i.value))
  return <figure className="hs-chart"><figcaption>{title}{note && <small>{note}</small>}</figcaption>{items.length ? <div role="list" className="hs-rows">{items.map(i => <div key={i.label} role="listitem" title={i.label + ': ' + (i.hint || i.text)}><span>{i.label}</span><i><u style={{ width: (i.of ?? 0) / max * 100 + '%' }}/><b style={{ width: i.value / max * 100 + '%' }}/></i><em>{i.text}</em></div>)}</div> : <p className="ch-none">Nothing to show yet</p>}</figure>
}
/** Amounts over time, oldest on the left. */
export function Columns({ title, items }: { title: string; items: Bar[] }) {
  const [at, setAt] = useState<number | null>(null), max = Math.max(1, ...items.map(i => i.value)), top = items.reduce((b, x, i) => x.value > items[b].value ? i : b, 0)
  return <figure className="hs-chart"><figcaption>{title}</figcaption>{items.some(i => i.value) ? <div className="hs-cols" role="list">{items.map((i, k) => <div key={i.label} role="listitem" tabIndex={0} aria-label={i.label + ': ' + i.text} onPointerEnter={() => setAt(k)} onPointerLeave={() => setAt(null)} onFocus={() => setAt(k)} onBlur={() => setAt(null)}>
    <em className={at === k || at === null && (k === top || k === items.length - 1) ? '' : 'is-quiet'}>{i.text}</em><i><b style={{ height: Math.max(i.value ? 2 : 0, i.value / max * 100) + '%' }}/></i><span>{i.label}</span></div>)}</div> : <p className="ch-none">Nothing collected in these months</p>}</figure>
}
/** Parts of one whole, darkest is fullest. The same numbers stand below in words. */
export function Parts({ title, items }: { title: string; items: { label: string; value: number; tone: string }[] }) {
  const sum = items.reduce((n, i) => n + i.value, 0)
  return <figure className="hs-chart"><figcaption>{title}</figcaption>{sum ? <><div className="hs-parts" aria-hidden="true">{items.filter(i => i.value).map(i => <i key={i.label} className={'is-' + i.tone} style={{ flexGrow: i.value }} title={i.label + ': ' + i.value}/>)}</div><dl className="hs-key">{items.map(i => <div key={i.label}><dt><i className={'is-' + i.tone}/>{i.label}</dt><dd>{i.value}<small>{Math.round(i.value / sum * 100)}%</small></dd></div>)}</dl></> : <p className="ch-none">Add rooms to see this</p>}</figure>
}
