import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Loader2, RefreshCw, RotateCcw, Search, XCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { MESSAGE_STATUSES, MODULE_ORDER, fmtDateTime, fmtMoney, type Connection, type MessageLog, type Usage } from './api'
import type { WaNotice } from './WhatsAppBusiness'

const PAGE = 50
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

export default function MessagesPanel({ schoolId, conn, usage, setNotice }: { schoolId: string; conn: Connection | null; usage: Usage[]; setNotice: (n: WaNotice) => void }) {
  const today = new Date().toISOString().slice(0, 10)
  const monthStart = today.slice(0, 8) + '01'
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(today)
  const [module, setModule] = useState('')
  const [status, setStatus] = useState('')
  const [recipient, setRecipient] = useState('')
  const [rows, setRows] = useState<MessageLog[]>([])
  const [count, setCount] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [summary, setSummary] = useState<Record<string, number>>({})

  const query = useCallback((head = false) => {
    let q = supabase.from('whatsapp_message_logs').select(head ? 'status' : '*', { count: 'exact', head: false }).eq('school_id', schoolId)
      .gte('queued_at', new Date(from + 'T00:00:00').toISOString()).lte('queued_at', new Date(to + 'T23:59:59').toISOString())
    if (module) q = q.eq('module', module)
    if (status && !head) q = q.eq('status', status)
    const r = recipient.trim()
    if (r) {
      const digits = r.replace(/[^0-9]/g, '')
      const safe = r.replace(/[%,()*\\]/g, ' ').slice(0, 60)
      q = digits.length >= 4 ? q.ilike('recipient_phone', `%${digits}%`) : q.or(`recipient_name.ilike.%${safe}%,student_name.ilike.%${safe}%`)
    }
    return q
  }, [schoolId, from, to, module, status, recipient])

  const load = useCallback(async () => {
    setLoading(true)
    const { data, count: c, error } = await query().order('queued_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
    const { data: st } = await query(true).limit(5000)
    setLoading(false)
    if (error) { setNotice({ tone: 'error', text: error.message }); return }
    setRows((data || []) as unknown as MessageLog[]); setCount(c || 0)
    const s: Record<string, number> = {}
    for (const r of (st || []) as unknown as { status: string }[]) s[r.status] = (s[r.status] || 0) + 1
    setSummary(s)
  }, [query, page, setNotice])
  useEffect(() => { void load() }, [load])

  const month = useMemo(() => usage.reduce((a, u) => ({ sent: a.sent + u.sent_count, delivered: a.delivered + u.delivered_count, read: a.read + u.read_count, failed: a.failed + u.failed_count, billable: a.billable + u.billable_count, cost: a.cost + Number(u.estimated_cost || 0) }), { sent: 0, delivered: 0, read: 0, failed: 0, billable: 0, cost: 0 }), [usage])

  const manage = async (log: MessageLog, action: 'retry' | 'cancel') => {
    const { error } = await supabase.rpc('whatsapp_manage_message', { p_school_id: schoolId, p_log_id: log.id, p_action: action })
    if (error) setNotice({ tone: 'error', text: error.message }); else { setNotice({ tone: 'success', text: action === 'retry' ? 'Message queued again.' : 'Message cancelled.' }); await load() }
  }

  const exportCsv = async () => {
    const { data, error } = await query().order('queued_at', { ascending: false }).limit(5000)
    if (error) { setNotice({ tone: 'error', text: error.message }); return }
    const head = ['Queued at', 'Recipient', 'Recipient name', 'Student', 'Admission no.', 'Category', 'Template', 'Status', 'Sent at', 'Delivered at', 'Read at', 'Failure reason', 'Meta message ID', 'Pricing category', 'Estimated charge']
    const lines = ((data || []) as unknown as MessageLog[]).map(r => [r.queued_at, r.recipient_phone, r.recipient_name, r.student_name, r.student_person_id, r.module, r.template_name, r.status, r.sent_at, r.delivered_at, r.read_at, r.failure_reason, r.wamid, r.pricing_category, r.estimated_cost].map(csvCell).join(','))
    const blob = new Blob(['﻿' + [head.map(csvCell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `whatsapp-messages-${schoolId}-${from}-to-${to}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }

  return <div className="ax-stack">
    <section className="wa-stats">
      <div><span>Sent this month</span><b>{month.sent}</b></div>
      <div><span>Delivered</span><b>{month.delivered}</b><small>{month.read} read</small></div>
      <div><span>Failed</span><b className={month.failed ? 'ax-danger-text' : ''}>{month.failed}</b></div>
      <div><span>Estimated Meta charges</span><b>{fmtMoney(month.cost, conn?.currency || 'INR')}</b><small>{month.billable} billable · paid by the school to Meta, separate from Acadamix subscription</small></div>
    </section>

    <section className="ax-card">
      <div className="ax-card-head"><div><h3>WhatsApp messages</h3><p className="ax-muted">Every queued, sent, delivered, read, failed and cancelled message for this school.</p></div>
        <div className="ax-inline-actions"><button className="secondary-action ax-compact" onClick={() => void load()}>{loading ? <Loader2 className="wa-spin" size={14} /> : <RefreshCw size={14} />} Refresh</button><button className="secondary-action ax-compact" onClick={exportCsv}><Download size={14} /> Export CSV</button></div></div>
      <div className="wa-filters">
        <label>From<input type="date" value={from} max={to} onChange={e => { setFrom(e.target.value); setPage(0) }} /></label>
        <label>To<input type="date" value={to} min={from} onChange={e => { setTo(e.target.value); setPage(0) }} /></label>
        <label>Category<select value={module} onChange={e => { setModule(e.target.value); setPage(0) }}><option value="">All</option>{[...MODULE_ORDER, 'Test'].map(m => <option key={m}>{m}</option>)}</select></label>
        <label>Status<select value={status} onChange={e => { setStatus(e.target.value); setPage(0) }}><option value="">All</option>{MESSAGE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="wa-search">Recipient<span><Search size={14} /><input value={recipient} onChange={e => { setRecipient(e.target.value); setPage(0) }} placeholder="Number, parent or student" /></span></label>
      </div>
      <div className="wa-status-strip">{MESSAGE_STATUSES.map(s => <span key={s} className={'wa-pill wa-msg-' + s}>{s} {summary[s] || 0}</span>)}</div>
      <div className="wa-table-wrap"><table className="ax-table wa-messages">
        <thead><tr><th>Recipient</th><th>Student</th><th>Category</th><th>Template</th><th>Sent</th><th>Status</th><th>Failure reason</th><th>Message ID</th><th></th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={9} className="ax-muted">{loading ? 'Loading…' : 'No messages for these filters.'}</td></tr> : rows.map(r => <tr key={r.id}>
          <td><span className="ax-mono">{r.recipient_phone}</span>{r.recipient_name && <small>{r.recipient_name}</small>}</td>
          <td>{r.student_name || '—'}{r.student_person_id && <small className="ax-mono">{r.student_person_id}</small>}</td>
          <td>{r.module || '—'}{r.is_test && <small>test</small>}</td>
          <td className="ax-mono">{r.template_name || '—'}</td>
          <td className="ax-nowrap">{fmtDateTime(r.sent_at || r.queued_at)}{!r.sent_at && <small>queued</small>}</td>
          <td><span className={'wa-pill wa-msg-' + r.status}>{r.status}</span></td>
          <td className="ax-small">{r.failure_reason ? <>{r.failure_reason}{r.failure_code && <small> code {r.failure_code}</small>}</> : '—'}</td>
          <td className="ax-mono ax-small wa-wamid" title={r.wamid || ''}>{r.wamid ? r.wamid.slice(0, 18) + '…' : '—'}</td>
          <td className="ax-nowrap">{(r.status === 'failed' || (r.status === 'cancelled' && !/opted out/i.test(r.failure_reason || ''))) && !r.is_test && <button className="ax-link-button" onClick={() => manage(r, 'retry')}><RotateCcw size={13} /> Retry</button>}
            {r.status === 'queued' && <button className="ax-link-button" onClick={() => manage(r, 'cancel')}><XCircle size={13} /> Cancel</button>}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="ax-form-footer"><span className="ax-muted ax-small">{count} message{count === 1 ? '' : 's'}</span>
        <button className="secondary-action ax-compact" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button className="secondary-action ax-compact" disabled={(page + 1) * PAGE >= count} onClick={() => setPage(p => p + 1)}>Next</button></div>
    </section>
  </div>
}
