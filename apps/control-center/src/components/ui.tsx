import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, CircleDashed, Download, Inbox, Loader2, Search, X, XCircle } from 'lucide-react'
import { download, toCsv } from '../lib/format'
import { auditedDownload } from '../lib/api'

const alertExportFailed = (e: unknown) => window.dispatchEvent(new CustomEvent('radx:toast', { detail: { title: `Export blocked: ${e instanceof Error ? e.message : 'audit log unavailable'}`, priority: 'high' } }))
import { ApiError } from '../lib/api'

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <div className="page-header"><div><h1>{title}</h1>{description && <p className="muted">{description}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>
}

export function Card({ title, actions, children, className = '', subtitle }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; subtitle?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && <header className="card-head"><div><h2>{title}</h2>{subtitle && <p className="muted small">{subtitle}</p>}</div>{actions && <div className="card-actions">{actions}</div>}</header>}
      <div className="card-body">{children}</div>
    </section>
  )
}

export function Kpi({ label, value, hint, tone, delta }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'warn' | 'bad'; delta?: number | null }) {
  return (
    <div className={`kpi ${tone ? `kpi-${tone}` : ''}`}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {(hint || delta !== undefined) && <span className="kpi-hint">
        {delta !== undefined && delta !== null && <span className={delta > 0 ? 'delta up' : delta < 0 ? 'delta down' : 'delta'}>{delta > 0 ? <ArrowUp size={12} /> : delta < 0 ? <ArrowDown size={12} /> : null}{Math.abs(delta)}%</span>}
        {hint}
      </span>}
    </div>
  )
}

const STATUS: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  ok: 'good', active: 'good', connected: 'good', success: 'good', captured: 'good', sent: 'good', delivered: 'good', resolved: 'good', approved: 'good', processed: 'good', READY: 'good', verified: 'good',
  waiting_user: 'warn', closed: 'neutral', trial: 'info', new: 'info', under_review: 'info', in_progress: 'info', investigating: 'info', queued: 'info', sending: 'info', received: 'info', normal: 'info', low: 'neutral',
  degraded: 'warn', pending_payment: 'warn', pending: 'warn', warn: 'warn', high: 'warn', medium: 'warn', authorized: 'warn', unknown: 'neutral', not_configured: 'neutral', skipped: 'neutral', ignored: 'neutral', dismissed: 'neutral', setup_pending: 'neutral', disabled: 'neutral', open: 'warn',
  down: 'bad', suspended: 'bad', expired: 'bad', failed: 'bad', error: 'bad', rejected: 'bad', bounced: 'bad', critical: 'bad', urgent: 'bad', refunded: 'neutral', partially_refunded: 'warn', denied: 'bad', failure: 'bad',
}
export function Badge({ value, label }: { value: string | null | undefined; label?: string }) {
  const v = String(value ?? 'unknown'); const tone = STATUS[v] ?? 'neutral'
  const Icon = tone === 'good' ? CheckCircle2 : tone === 'bad' ? XCircle : tone === 'warn' ? AlertTriangle : CircleDashed
  return <span className={`badge badge-${tone}`}><Icon size={12} aria-hidden />{label ?? v.replace(/_/g, ' ')}</span>
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="state"><Loader2 className="spin" size={20} /><span>{label}</span></div>
}
export function ErrorState({ error, retry }: { error: ApiError | Error | null; retry?: () => void }) {
  if (!error) return null
  const forbidden = error instanceof ApiError && error.status === 403
  return <div className="state state-error"><AlertTriangle size={20} /><div><strong>{forbidden ? 'Not allowed' : 'Could not load this data'}</strong><p className="muted">{error.message}</p></div>{retry && !forbidden && <button className="btn" onClick={retry}>Retry</button>}</div>
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="state state-empty"><Inbox size={20} /><div><strong>{title}</strong>{children && <p className="muted">{children}</p>}</div></div>
}
export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <div className={`note note-${tone}`}>{children}</div>
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string; hidden?: boolean }[]; value: string; onChange: (id: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.filter((t) => !t.hidden).map((t) => <button key={t.id} role="tab" aria-selected={t.id === value} className={t.id === value ? 'tab active' : 'tab'} onClick={() => onChange(t.id)}>{t.label}</button>)}</div>
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

/** Confirmation dialog for sensitive actions: optional fields, a mandatory reason, and an explicit confirm button. */
export function ActionDialog({ title, description, confirmLabel = 'Confirm', danger, requireReason = true, onClose, onConfirm, children, confirmText }: {
  title: string; description?: ReactNode; confirmLabel?: string; danger?: boolean; requireReason?: boolean; confirmText?: string
  onClose: () => void; onConfirm: (reason: string) => Promise<unknown>; children?: ReactNode
}) {
  const [reason, setReason] = useState(''); const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setErr(null)
    if (requireReason && reason.trim().length < 5) return setErr('Enter a reason (at least 5 characters). It is stored in the audit trail.')
    if (confirmText && typed !== confirmText) return setErr(`Type ${confirmText} to confirm.`)
    setBusy(true)
    try { await onConfirm(reason.trim()); onClose() } catch (e) { setErr(e instanceof Error ? e.message : 'Action failed.') } finally { setBusy(false) }
  }
  return (
    <Modal title={title} onClose={onClose}>
      {description && <div className="muted mb">{description}</div>}
      <div className="stack">
        {children}
        {requireReason && <label className="field"><span>Reason (recorded in the audit trail)</span><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        {confirmText && <label className="field"><span>Type <code>{confirmText}</code> to confirm</span><input value={typed} onChange={(e) => setTyped(e.target.value)} /></label>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="row-end"><button className="btn" onClick={onClose}>Cancel</button><button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy} onClick={go}>{busy ? 'Working…' : confirmLabel}</button></div>
      </div>
    </Modal>
  )
}

export type Column<T> = { key: string; label: string; render?: (row: T) => ReactNode; sort?: (row: T) => string | number; align?: 'right'; width?: string; csv?: (row: T) => unknown }
export function DataTable<T extends Record<string, any>>({ rows, columns, searchKeys, pageSize = 25, onRow, empty = 'Nothing to show yet.', exportName, toolbar }: {
  rows: T[]; columns: Column<T>[]; searchKeys?: string[]; pageSize?: number; onRow?: (r: T) => void; empty?: ReactNode; exportName?: string; toolbar?: ReactNode
}) {
  const [q, setQ] = useState(''); const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null); const [page, setPage] = useState(0)
  const filtered = useMemo(() => {
    let r = rows
    if (q && searchKeys) { const s = q.toLowerCase(); r = r.filter((x) => searchKeys.some((k) => String(x[k] ?? '').toLowerCase().includes(s))) }
    if (sort) { const c = columns.find((c) => c.key === sort.key); const val = (x: T) => (c?.sort ? c.sort(x) : x[sort.key] ?? ''); r = [...r].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.dir) }
    return r
  }, [rows, q, sort, columns, searchKeys])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)); const cur = Math.min(page, pages - 1)
  const view = filtered.slice(cur * pageSize, cur * pageSize + pageSize)
  return (
    <div className="table-wrap">
      {(searchKeys || exportName || toolbar) && <div className="table-toolbar">
        {searchKeys && <div className="search"><Search size={15} /><input placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} aria-label="Search table" /></div>}
        <div className="toolbar-right">{toolbar}{exportName && <button className="btn btn-sm" onClick={() => auditedDownload(exportName, filtered.length, () => download(`${exportName}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(filtered.map((r) => Object.fromEntries(columns.map((c) => [c.label, c.csv ? c.csv(r) : r[c.key]])))))).catch((e) => alertExportFailed(e))}><Download size={14} />CSV</button>}</div>
      </div>}
      <div className="table-scroll">
        <table className="table">
          <thead><tr>{columns.map((c) => <th key={c.key} style={{ width: c.width, textAlign: c.align }} onClick={() => setSort(sort?.key === c.key ? { key: c.key, dir: sort.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 })} className="sortable">{c.label}{sort?.key === c.key && (sort.dir === 1 ? ' ↑' : ' ↓')}</th>)}</tr></thead>
          <tbody>
            {view.map((r, i) => <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'clickable' : ''}>{columns.map((c) => <td key={c.key} style={{ textAlign: c.align }}>{c.render ? c.render(r) : (r[c.key] ?? '—')}</td>)}</tr>)}
            {!view.length && <tr><td colSpan={columns.length}><div className="table-empty">{empty}</div></td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && <div className="pager"><span className="muted small">{filtered.length} rows</span><button className="btn btn-sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</button><span className="small">{cur + 1} / {pages}</span><button className="btn btn-sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</button></div>}
    </div>
  )
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const preset = (days: number) => { const t = new Date(Date.now() + 5.5 * 3600e3); const f = new Date(t.getTime() - (days - 1) * 86400e3); onChange(f.toISOString().slice(0, 10), t.toISOString().slice(0, 10)) }
  return (
    <div className="daterange">
      {[7, 30, 90, 365].map((d) => <button key={d} className="btn btn-sm" onClick={() => preset(d)}>{d === 365 ? '1y' : `${d}d`}</button>)}
      <input type="date" value={from} max={to} onChange={(e) => onChange(e.target.value, to)} aria-label="From date" />
      <span className="muted">to</span>
      <input type="date" value={to} min={from} onChange={(e) => onChange(from, e.target.value)} aria-label="To date" />
    </div>
  )
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return <dl className="kv">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? '—'}</dd></div>)}</dl>
}

export function Meter({ value, max, label }: { value: number; max: number | null | undefined; label?: string }) {
  if (!max) return <span className="muted small">{label ?? 'No limit configured'}</span>
  const p = Math.min(100, (value / max) * 100)
  return <div className="meter" title={`${p.toFixed(1)}%`}><div className={`meter-fill ${p >= 90 ? 'bad' : p >= 75 ? 'warn' : ''}`} style={{ width: `${p}%` }} /><span className="small">{p.toFixed(0)}%</span></div>
}
