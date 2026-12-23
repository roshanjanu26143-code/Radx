import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react'
import { AlertTriangle, Download, HardDrive, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { readableError } from '../admin-settings/api'
import type { PushNotice } from '../admin-settings/AdminSettings'
import { refreshEntitlements } from '../subscription/entitlements'
import { printInvoice, type Invoice } from '../subscription/invoice'
import './storage.css'

/** Storage of one school, for its own Admin. Every figure is worked out in the database (get_school_storage_center). */
type Source = 'measured' | 'estimated' | 'unavailable'
type Bill = {
  id: string; invoice_no: string; issued_at: string; period_start: string; period_end: string; due_date: string; total_paise: number; outstanding_paise: number; status: string; is_overdue: boolean; document: Invoice; credit_notes: Invoice[]
  payments: { id: string; reference: string; method: string | null; provider: string; amount_paise: number; refunded_paise: number; received_on: string }[]
}
type Center = {
  school: {
    plan_name: string | null; unlimited: boolean; allocated_bytes: number | null; extra_bytes: number; included_bytes: number | null; used_bytes: number; images_count: number | null; files_count: number | null; additional_bytes: number; percent: number | null; alert_step: number
    limit_reached_at: string | null; last_sync_at: string | null; price_paise: number; charge_paise: number; outstanding_paise: number; month: { month: string; days: number; average_bytes: number; included_bytes: number | null; additional_gb: number; amount_paise: number }
  }
  blocks_uploads: boolean; breakdown: { key: string; label: string; source: Source; bytes: number | null; count: number | null }[]; data: { name: string; rows: number; bytes_estimate: number }[]; data_measured_at: string | null
  daily: { day: string; used_bytes: number; allocated_bytes: number | null }[]; activity: { id: number; at: string; kind: string; images: number; files: number; bytes: number; old_bytes: number | null; new_bytes: number | null }[]
  bills: Bill[]; requests: { id: string; token: string; extra_bytes: number; quoted_paise: number | null; status: string; created_at: string; reviewer_note: string | null }[]
  alerts: { id: number; severity: string; title: string; body: string; created_at: string }[]; policy: { limit_policy: string; grace_days: number }
}

const GB = 1073741824, KB = 1024
const size = (b: number | null | undefined) => {
  if (b === null || b === undefined) return '—'
  const v = Number(b), [n, u] = v >= GB ? [v / GB, 'GB'] : v >= KB * KB ? [v / KB / KB, 'MB'] : v >= KB ? [v / KB, 'KB'] : [v, 'B']
  return `${n.toLocaleString('en-IN', { maximumFractionDigits: n < 10 && u !== 'B' ? 2 : n < 100 && u !== 'B' ? 1 : 0 })} ${u}`
}
const rupees = (p: number | null | undefined) => (p === null || p === undefined ? '—' : `₹${(Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`)
const date = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const month = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const STEP = [['', 'Normal'], ['', 'Getting full'], ['warning', 'High usage'], ['danger', 'Critical'], ['danger', 'Limit reached']] as const
const BILL: Record<string, [string, string]> = { paid: ['Paid', 'good'], pending: ['To pay', 'warn'], overdue: ['Overdue', 'bad'], partially_paid: ['Partly paid', 'warn'], waived: ['Waived', 'info'] }
const REQUEST: Record<string, [string, string]> = { pending: ['Waiting for RADX', 'warn'], approved: ['Approved', 'good'], rejected: ['Declined', 'bad'], cancelled: ['Cancelled', 'info'] }
const Tag = ({ v }: { v?: [string, string] }) => <span className={`st-tag ${v?.[1] ?? 'info'}`}>{v?.[0] ?? '—'}</span>
const things = (a: { images: number; files: number }) => [a.images && `${a.images} image${a.images === 1 ? '' : 's'}`, a.files && `${a.files} file${a.files === 1 ? '' : 's'}`].filter(Boolean).join(', ')

export default function SchoolStorage({ schoolId, schoolName, pushNotice }: { schoolId: string; schoolName: string; pushNotice: PushNotice }) {
  const [d, setD] = useState<Center | null>(null), [error, setError] = useState(''), [ask, setAsk] = useState(false), [days, setDays] = useState(90), [allData, setAllData] = useState(false)
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('get_school_storage_center', { p_school_id: schoolId })
    if (e) setError(readableError(e)); else { setError(''); setD(data as Center) }
  }, [schoolId])
  useEffect(() => { void load() }, [load])
  if (error && !d) return <section className="ax-card"><h3>Storage</h3><p className="ax-error-text">{error}</p><button type="button" className="secondary-action" onClick={() => void load()}>Try again</button></section>
  if (!d) return <section className="ax-card" role="status"><p className="ax-muted">Loading storage…</p></section>
  const s = d.school, pending = d.requests.find(r => r.status === 'pending'), [tone, state] = STEP[s.alert_step] ?? STEP[0]
  const biggest = Math.max(1, ...d.breakdown.map(b => Number(b.bytes ?? 0))), payments = d.bills.flatMap(b => b.payments.map(p => ({ ...p, invoice: b.invoice_no })))
  const cancel = async (id: string) => {
    const { error: e } = await supabase.rpc('cancel_subscription_request', { p_request_id: id })
    if (e) pushNotice({ tone: 'error', title: 'Request not cancelled', body: readableError(e) }); else { pushNotice({ tone: 'info', title: 'Storage request cancelled' }); await load() }
  }
  const ends = s.limit_reached_at ? new Date(s.limit_reached_at).getTime() + d.policy.grace_days * 86400e3 : 0, inGrace = ends > Date.now()
  return <div className="ax-stack st">
    <section className="ax-card">
      <div className="ax-card-head"><div><h3>Storage</h3><p className="ax-muted">{s.plan_name ? `${s.plan_name} plan. ` : ''}{s.last_sync_at ? `Measured ${new Date(s.last_sync_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}.` : 'Not measured yet.'}</p></div>
        <button type="button" className="primary-action" disabled={!!pending} onClick={() => setAsk(true)}><HardDrive size={15} /> Request additional storage</button></div>
      <div className="st-total"><b>{size(s.used_bytes)}</b><span>{s.unlimited ? 'used, no limit' : s.allocated_bytes === null ? 'used, no limit set' : `used of ${size(s.allocated_bytes)}`}</span>{s.percent !== null && <em className={tone}>{s.percent}%, {state.toLowerCase()}</em>}</div>
      {s.percent !== null && <div className="ax-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, s.percent)} aria-label="Storage used"><i className={tone} style={{ width: `${Math.min(100, s.percent)}%` }} /></div>}
      <div className="ax-stat-grid">
        <div className="ax-stat"><span>Remaining</span><b>{s.allocated_bytes === null ? '—' : size(Math.max(0, s.allocated_bytes - s.used_bytes))}</b></div>
        <div className="ax-stat"><span>Included in your plan</span><b>{size(s.included_bytes)}</b></div>
        <div className="ax-stat"><span>Extra approved by RADX</span><b>{size(s.extra_bytes)}</b></div>
        <div className="ax-stat"><span>Charge this month so far</span><b>{rupees(s.charge_paise)}</b><small>{s.month.additional_gb} GB extra at {rupees(s.price_paise)} per GB</small></div>
      </div>
      {s.alert_step >= 2 && <p className={`st-alert ${tone}`}><AlertTriangle size={16} /><span>{s.alert_step < 4 ? 'Your storage is nearly full. Ask for more before uploads are affected.' : !d.blocks_uploads || d.policy.limit_policy === 'never_block' ? 'Your storage is full. Uploads still work, but please ask for more.' : inGrace ? `Your storage is full. Uploads work until ${date(new Date(ends).toISOString())}.` : 'Your storage is full and new uploads are paused. Free space or ask for more.'} Your files are never deleted automatically.</span></p>}
      {pending && <p className="st-alert"><HardDrive size={16} /><span>You asked for {size(pending.extra_bytes)} more ({pending.token}). RADX will approve or decline it. <button type="button" className="ax-link-button" onClick={() => void cancel(pending.id)}>Cancel request</button></span></p>}
    </section>

    <section className="ax-card"><div className="ax-card-head"><h3>Storage history</h3><div className="st-seg" role="group" aria-label="Period">{[30, 90, 365].map(n => <button type="button" key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n === 365 ? '1 year' : `${n} days`}</button>)}</div></div><History rows={d.daily.slice(-days)} /></section>

    <section className="ax-card"><h3>What uses your storage</h3><p className="ax-muted">Only your school can see this list. RADX sees just the number and size of images and files.</p>
      <div className="ax-table-wrap"><table className="ax-table st-parts"><thead><tr><th>Type</th><th className="r">Files</th><th className="r">Size</th><th className="r">Share</th><th /></tr></thead><tbody>
        {d.breakdown.map(b => <tr key={b.key}><td>{b.label}{b.source === 'estimated' && <small>Estimate, not part of your storage limit</small>}{b.source === 'unavailable' && <small>Kept by the hosting provider, no size per school</small>}</td><td className="r">{b.count ?? '—'}</td><td className="r">{b.source === 'unavailable' ? 'Not available' : `${b.source === 'estimated' ? 'about ' : ''}${size(b.bytes)}`}</td>
          <td className="r">{b.source === 'measured' && s.used_bytes ? `${(Number(b.bytes) / s.used_bytes * 100).toFixed(1)}%` : '—'}</td><td className="st-bar">{b.source !== 'unavailable' && <div className="ax-mini-bar"><i style={{ width: `${Number(b.bytes ?? 0) / biggest * 100}%` }} /></div>}</td></tr>)}
      </tbody></table></div></section>

    <section className="ax-card"><h3>Storage bills</h3><p className="ax-muted">You pay for your average use above the included storage. Nothing is charged automatically.{s.outstanding_paise > 0 && <> <b>To pay now: {rupees(s.outstanding_paise)}.</b></>}</p>
      {d.bills.length ? <div className="ax-table-wrap"><table className="ax-table st-bills"><thead><tr><th>Invoice</th><th>For</th><th className="r">Total</th><th className="r">To pay</th><th>Due</th><th>Status</th><th /></tr></thead><tbody>
        {d.bills.map(b => <tr key={b.id}><td>{b.invoice_no}<small>{date(b.issued_at)}</small></td><td>{month(b.period_start)}{b.period_end.slice(0, 7) !== b.period_start.slice(0, 7) && ` to ${month(b.period_end)}`}</td><td className="r">{rupees(b.total_paise)}</td><td className="r">{rupees(b.outstanding_paise)}</td><td>{date(b.due_date)}</td><td><Tag v={b.is_overdue ? BILL.overdue : BILL[b.status]} /></td>
          <td className="ax-cell-actions">{[b.document, ...b.credit_notes].map(x => <button key={x.invoice_no} type="button" className="ax-link-button" aria-label={`Download ${x.invoice_no}`} onClick={() => printInvoice(x)}><Download size={14} /> {x.doc_type === 'invoice' ? 'PDF' : 'Credit note'}</button>)}</td></tr>)}
      </tbody></table></div> : <p>No storage invoice yet.</p>}
      {payments.length > 0 && <><h4>Payments received</h4><div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Date</th><th>Invoice</th><th>Reference</th><th className="r">Amount</th></tr></thead><tbody>{payments.map(p => <tr key={p.id}><td>{date(p.received_on)}</td><td>{p.invoice}</td><td className="ax-mono">{p.reference}</td><td className="r">{rupees(p.amount_paise - p.refunded_paise)}</td></tr>)}</tbody></table></div></>}
    </section>

    {d.requests.length > 0 && <section className="ax-card"><h3>Storage requests</h3><div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Number</th><th className="r">Extra storage</th><th className="r">Most it can cost</th><th>Sent</th><th>Status</th><th>RADX reply</th></tr></thead><tbody>
      {d.requests.map(r => <tr key={r.id}><td className="ax-mono">{r.token}</td><td className="r">{size(r.extra_bytes)}</td><td className="r">{rupees(r.quoted_paise)} a month</td><td>{date(r.created_at)}</td><td><Tag v={REQUEST[r.status]} /></td><td>{r.reviewer_note || '—'}</td></tr>)}</tbody></table></div></section>}

    <div className="ax-grid-2">
      <section className="ax-card"><h3>Your records</h3><p className="ax-muted">Exact counts{d.data_measured_at ? `, ${date(d.data_measured_at)}` : ', counted once a day'}.</p>{d.data.length ? <><ul className="st-list">{d.data.filter(t => t.rows > 0).slice(0, allData ? undefined : 8).map(t => <li key={t.name}><span>{t.name}</span><b>{t.rows.toLocaleString('en-IN')}</b></li>)}</ul>{d.data.length > 8 && <button type="button" className="ax-link-button" onClick={() => setAllData(!allData)}>{allData ? 'Show fewer' : `Show all ${d.data.length}`}</button>}</> : <p>Not counted yet.</p>}</section>
      <section className="ax-card"><h3>Recent storage activity</h3>{d.activity.length ? <ul className="st-list">{d.activity.slice(0, 9).map(a => <li key={a.id}><span>{a.kind === 'delete' ? `Deleted ${things(a)}` : a.kind === 'size_change' ? `Replaced ${things(a)}` : a.kind === 'limit_change' ? `Limit changed to ${size(a.new_bytes)}` : `Uploaded ${things(a)}`}<small>{date(a.at)}</small></span><b>{a.kind === 'limit_change' ? '' : `${a.kind === 'delete' || a.bytes < 0 ? '−' : '+'}${size(Math.abs(a.bytes))}`}</b></li>)}</ul> : <p>No activity recorded yet.</p>}</section>
    </div>
    {ask && <RequestDialog schoolId={schoolId} schoolName={schoolName} s={s} onClose={() => setAsk(false)} onSent={async token => { setAsk(false); await load(); void refreshEntitlements(schoolId); pushNotice({ tone: 'success', title: 'Storage request sent to RADX', body: `Request ${token}. Your storage changes only after RADX approves it.`, sticky: true }) }} />}
  </div>
}

function RequestDialog({ schoolId, schoolName, s, onClose, onSent }: { schoolId: string; schoolName: string; s: Center['school']; onClose: () => void; onSent: (token: string) => Promise<void> }) {
  const [gb, setGb] = useState('10'), [note, setNote] = useState(''), [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const n = Number(gb), valid = Number.isInteger(n) && n >= 1 && n <= 5000
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [onClose])
  const send = async () => {
    setBusy(true); setError('')
    const { data, error: e } = await supabase.rpc('request_additional_storage', { p_school_id: schoolId, p_gb: n, p_note: note.trim() || null, p_confirmed: ok })
    if (e) { setError(readableError(e)); setBusy(false) } else await onSent((data as { token: string }).token)
  }
  return <div className="ax-modal-backdrop"><div className="ax-modal" role="dialog" aria-modal="true" aria-labelledby="st-ask"><header><h3 id="st-ask">Request additional storage</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
    <label>Extra storage in GB<input autoFocus type="number" min={1} max={5000} step={1} value={gb} onChange={e => setGb(e.target.value)} /></label>
    <table className="ax-table"><tbody><tr><th>Your storage now</th><td>{s.allocated_bytes === null ? 'No limit set' : size(s.allocated_bytes)}</td></tr><tr><th>After approval</th><td><b>{valid ? size((s.allocated_bytes ?? 0) + n * GB) : '—'}</b></td></tr><tr><th>Price</th><td>{rupees(s.price_paise)} per GB a month</td></tr><tr><th>If you use all of it</th><td><b>{valid ? `${rupees(n * s.price_paise)} a month` : '—'}</b> before tax</td></tr></tbody></table>
    <p className="ax-muted">You pay only for what you use above your included storage, on average over the month.</p>
    <label>Why do you need it? (optional)<textarea rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label>
    <label className="ax-check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> I ask RADX for this storage for {schoolName}.</label>
    {error && <p className="ax-error-text" role="alert">{error}</p>}
    <footer><button type="button" className="secondary-action" onClick={onClose}>Go back</button><button type="button" className="primary-action" disabled={!valid || !ok || busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Send request'}</button></footer></div></div>
}

function History({ rows }: { rows: Center['daily'] }) {
  const [at, setAt] = useState<number | null>(null)
  const { line, area, max, x, y } = useMemo(() => {
    const top = Math.max(1, ...rows.map(r => r.used_bytes)) * 1.15, px = (i: number) => rows.length < 2 ? 350 : (i / (rows.length - 1)) * 700, py = (v: number) => 160 - (v / top) * 150
    const l = rows.map((r, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(r.used_bytes).toFixed(1)}`).join(' ')
    return { line: l, area: `${l} L${px(rows.length - 1)},160 L${px(0)},160 Z`, max: top, x: px, y: py }
  }, [rows])
  if (rows.length < 2) return <p className="ax-muted">The chart appears after two days of measuring.</p>
  const move = (e: MouseEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(rows.length - 1, Math.round((e.clientX - b.left) / b.width * (rows.length - 1))))) }
  const r = rows[at ?? rows.length - 1]
  return <div className="st-chart"><p><b>{size(r.used_bytes)}</b> on {date(r.day)}</p>
    <svg viewBox="0 0 700 165" preserveAspectRatio="none" role="img" aria-label={`Storage used from ${date(rows[0].day)} to ${date(rows[rows.length - 1].day)}`} onMouseMove={move} onMouseLeave={() => setAt(null)}>{[0.25, 0.5, 0.75].map(t => <line key={t} x1="0" x2="700" y1={y(max * t)} y2={y(max * t)} className="g" />)}<path d={area} className="a" /><path d={line} className="l" />{at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2="160" className="c" />}</svg>
    <div className="st-axis"><span>{date(rows[0].day)}</span><span>{date(rows[rows.length - 1].day)}</span></div></div>
}
