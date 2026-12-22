import { useEffect, useRef, type ReactNode } from 'react'
import { CircleCheck, Info, ShieldAlert, TriangleAlert, X } from 'lucide-react'
import { PRIORITY, STATUS, type IncidentRow, type IncidentStatus, type Priority } from './api'

export function Head({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  return <div className="cs-head"><div><h1>{title}</h1>{text && <p>{text}</p>}</div>{children && <div className="cs-row cs-noprint">{children}</div>}</div>
}
const NOTE = { info: Info, warn: TriangleAlert, bad: ShieldAlert, good: CircleCheck }
export function Note({ tone = 'info', title, children }: { tone?: keyof typeof NOTE; title?: ReactNode; children?: ReactNode }) {
  const Icon = NOTE[tone]
  return <div className={'cs-note ' + tone} role={tone === 'bad' ? 'alert' : undefined}><Icon size={18} aria-hidden/><div>{title && <b>{title}</b>}{children && <div className="cs-small">{children}</div>}</div></div>
}
const PRI = { critical: ShieldAlert, high: TriangleAlert, informational: Info }
export const PriorityIcon = ({ p }: { p: Priority }) => { const Icon = PRI[p]; return <span className={'cs-pri ' + p} title={PRIORITY[p]}><Icon size={15} aria-label={PRIORITY[p]}/></span> }
const TONE: Partial<Record<IncidentStatus, string>> = { new: 'bad', awaiting_review: 'bad', escalated: 'bad', acknowledged: 'warn', under_investigation: 'warn', confirmed: 'bad', resolved: 'good' }
export const StatusTag = ({ i }: { i: Pick<IncidentRow, 'status' | 'kind'> }) => <span className={'cs-tag ' + (TONE[i.status] ?? '')}>{STATUS[i.status]}</span>

export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current()
      if (e.key !== 'Tab' || !box.current) return
      const all = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea,a[href]')], first = all[0], last = all[all.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { e.preventDefault(); last?.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); before?.focus?.() }
  }, [])
  return <div className="cs cs-dialog-back"><div className="cs-dialog" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
    <header><h2>{title}</h2><button type="button" className="cs-btn is-quiet" onClick={onClose} aria-label="Close"><X size={18}/></button></header>
    <div className="cs-dialog-body">{children}</div>{footer && <footer>{footer}</footer>}
  </div></div>
}
