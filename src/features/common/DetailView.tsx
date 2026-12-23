import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import './common.css'

/** Shows one record in place of the list, inside the app layout. Every View button opens this, so Back always works the same way. */
export default function DetailView({ title, subtitle, back = 'Back', onBack, actions, badge, children }: { title: string; subtitle?: ReactNode; back?: string; onBack: () => void; actions?: ReactNode; badge?: ReactNode; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }); heading.current?.closest('.vertical-page-content,.page-content,main')?.scrollTo?.({ top: 0 }); window.scrollTo({ top: 0 }) }, [title])
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest?.('input,select,textarea') && !document.querySelector('[role=dialog]')) onBack() }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key) }, [onBack])
  return <section className="workspace-panel dv">
    <header className="dv-head"><button type="button" className="dv-back" onClick={onBack}><ArrowLeft size={16}/> {back}</button><div className="dv-title"><h2 ref={heading} tabIndex={-1}>{title}{badge}</h2>{subtitle && <p>{subtitle}</p>}</div>{actions && <div className="dv-actions">{actions}</div>}</header>
    <div className="dv-body">{children}</div>
  </section>
}
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="dv-facts">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === '' || value === null || value === undefined ? '—' : value}</dd></div>)}</dl>
}
/** Page title row with the filter button on the right. */
export function PageHead({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  return <header className="pg-head"><div><h2>{title}</h2>{text && <p>{text}</p>}</div>{children && <div className="pg-tools">{children}</div>}</header>
}
export function Badge({ tone = 'grey', children }: { tone?: 'grey' | 'green' | 'amber' | 'red' | 'blue'; children: ReactNode }) { return <span className={'pg-badge is-' + tone}>{children}</span> }
