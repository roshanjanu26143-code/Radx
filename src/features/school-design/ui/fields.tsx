import {useEffect, useState, type ReactNode} from 'react'

/** Number input that commits on blur / Enter, so typing "1." does not fight the store. */
export function NumField({label, value, onChange, step = 0.1, min, max, unit, disabled, title}: {label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; unit?: string; disabled?: boolean; title?: string}) {
  const [text, setText] = useState(fmt(value))
  useEffect(() => setText(fmt(value)), [value])
  const commit = () => {
    const v = Number(text)
    if (!Number.isFinite(v)) { setText(fmt(value)); return }
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))
    if (clamped !== value) onChange(clamped)
    setText(fmt(clamped))
  }
  return <label className="sd-field sd-num" title={title}>
    <span>{label}</span>
    <div><input type="number" step={step} value={text} disabled={disabled} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}/>{unit && <em>{unit}</em>}</div>
  </label>
}
const fmt = (v: number) => String(Math.round(v * 100) / 100)

export function TextField({label, value, onChange, placeholder, disabled, title, mono}: {label: string; value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean; title?: string; mono?: boolean}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return <label className="sd-field" title={title}>
    <span>{label}</span>
    <input className={mono ? 'is-mono' : ''} value={text} placeholder={placeholder} disabled={disabled} onChange={e => setText(e.target.value)}
      onBlur={() => { if (text !== value) onChange(text) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}/>
  </label>
}

export function SelectField<T extends string>({label, value, options, onChange, disabled, title}: {label: string; value: T; options: {value: T; label: string}[]; onChange: (v: T) => void; disabled?: boolean; title?: string}) {
  return <label className="sd-field" title={title}>
    <span>{label}</span>
    <select value={value} disabled={disabled} onChange={e => onChange(e.target.value as T)}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  </label>
}

export function ColorField({label, value, onChange}: {label: string; value: string; onChange: (v: string) => void}) {
  return <label className="sd-field sd-color"><span>{label}</span><div><input type="color" value={value} onChange={e => onChange(e.target.value)}/><code>{value.toUpperCase()}</code></div></label>
}

export function Section({title, children, actions, closed}: {title: string; children: ReactNode; actions?: ReactNode; /** less used settings start folded */ closed?: boolean}) {
  if (closed) return <details className="sd-section"><summary><h4>{title}</h4></summary><div className="sd-section-body">{children}</div></details>
  return <section className="sd-section"><header><h4>{title}</h4>{actions}</header><div className="sd-section-body">{children}</div></section>
}

export function IconButton({icon, label, onClick, active, disabled, danger, className, shortcut}: {icon: ReactNode; label: string; onClick?: () => void; active?: boolean; disabled?: boolean; danger?: boolean; className?: string; shortcut?: string}) {
  return <button type="button" className={'sd-icon-btn' + (active ? ' is-active' : '') + (danger ? ' is-danger' : '') + (className ? ' ' + className : '')} onClick={onClick} disabled={disabled}
    title={label + (shortcut ? ' (' + shortcut + ')' : '')} aria-label={label} aria-pressed={active}>{icon}</button>
}
