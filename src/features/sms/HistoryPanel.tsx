import { Fragment, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, History, RefreshCw } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { CATEGORY_LABEL, fmtDateTime, fmtMoney, fmtNumber, type MessageLog, type MessageStatus } from './api'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import type { Notify } from './SmsConnector'

type StandardOption = { name: string; sections: string[] }
const STATUSES: MessageStatus[] = ['queued', 'processing', 'submitted', 'sent', 'delivered', 'failed', 'cancelled']
const STATUS_TONE: Record<MessageStatus, string> = { queued: 'idle', processing: 'idle', submitted: 'warn', sent: 'warn', delivered: 'ok', failed: 'bad', cancelled: 'idle' }
const PAGE = 50, LIMIT = 5000
const today = () => new Date().toISOString().slice(0, 10)
const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10) }

type Filters = { from: string; to: string; standard: string; section: string; category: string; status: string; phone: string }

export default function HistoryPanel({ schoolId, standards, notify }: { schoolId: string; standards: StandardOption[]; notify: Notify }) {
  const [f, setF] = useState<Filters>({ from: monthStart(), to: today(), standard: '', section: '', category: '', status: '', phone: '' })
  const [rows, setRows] = useState<MessageLog[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [summary, setSummary] = useState({ sent: 0, delivered: 0, failed: 0, pending: 0, credits: 0 })
  const [rate, setRate] = useState<number | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  const query = (select: string, opts?: { count?: 'exact'; head?: boolean }, everything = false) => {
    let q = supabase.from('sms_message_logs').select(select, opts).eq('school_id', schoolId)
    if (everything) return q
    q = q
      .gte('queued_at', new Date(f.from + 'T00:00:00+05:30').toISOString()).lte('queued_at', new Date(f.to + 'T23:59:59.999+05:30').toISOString())
    if (f.standard) q = q.eq('standard_name', f.standard)
    if (f.section) q = q.eq('section_name', f.section)
    if (f.category) q = q.eq('category', f.category)
    if (f.status) q = q.eq('status', f.status)
    const digits = f.phone.replace(/\D/g, '').slice(-10)
    if (digits) q = q.like('recipient_phone', '%' + digits + '%')
    return q
  }

  const load = async (p = page) => {
    setLoading(true)
    const { data, count, error } = await query('*', { count: 'exact' }).order('queued_at', { ascending: false }).range(p * PAGE, p * PAGE + PAGE - 1)
    if (error) notify('error', error.message)
    setRows((data || []) as unknown as MessageLog[]); setTotal(count || 0)
    const counts = await Promise.all([['submitted', 'sent', 'delivered'], ['delivered'], ['failed'], ['queued', 'processing']].map(async s => {
      const { count: c } = await query('id', { count: 'exact', head: true }).in('status', s); return c || 0
    }))
    const { data: creditRows } = await query('credits,segments,status,is_simulated').in('status', ['submitted', 'sent', 'delivered', 'failed']).limit(10000)
    const credits = ((creditRows || []) as unknown as { credits: number | null; segments: number; is_simulated: boolean }[]).filter(r => !r.is_simulated).reduce((s, r) => s + (r.credits ?? r.segments), 0)
    setSummary({ sent: counts[0], delivered: counts[1], failed: counts[2], pending: counts[3], credits })
    setLoading(false)
  }
  useEffect(() => { supabase.from('sms_connections').select('cost_per_sms').eq('school_id', schoolId).maybeSingle().then(({ data }) => setRate(data?.cost_per_sms ?? null)) }, [schoolId])
  useEffect(() => { setPage(0); void load(0) }, [schoolId, f])

  const sections = standards.find(s => s.name === f.standard)?.sections || []
  const set = (patch: Partial<Filters>) => setF({ ...f, ...patch })
  const fields: FilterField[] = [
    { key: 'from', label: 'From', type: 'date', value: f.from, required: true, onChange: v => { if (v) set({ from: v }) } },
    { key: 'to', label: 'To', type: 'date', value: f.to, required: true, onChange: v => { if (v) set({ to: v }) } },
    { key: 'standard', label: 'Standard', value: f.standard, onChange: v => set({ standard: v, section: '' }), options: [{ value: '', label: 'All' }, ...standards.map(s => s.name)] },
    ...(f.standard ? [{ key: 'section', label: 'Section', value: f.section, onChange: (v: string) => set({ section: v }), options: [{ value: '', label: 'All' }, ...sections] }] : []),
    { key: 'category', label: 'Category', value: f.category, onChange: v => set({ category: v }), options: [{ value: '', label: 'All' }, ...Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))] },
    { key: 'status', label: 'Status', value: f.status, onChange: v => set({ status: v }), options: [{ value: '', label: 'All' }, ...STATUSES] },
    { key: 'phone', label: 'Recipient number', type: 'search', value: f.phone, onChange: v => set({ phone: v }), placeholder: '98765' },
  ]
  /** At most the latest 5,000 messages, read 1,000 at a time because the server never returns more at once. */
  const build = async (scope: 'filtered' | 'all') => {
    const list: MessageLog[] = []
    for (let offset = 0; offset < LIMIT; offset += 1000) {
      const { data, error } = await query('*', undefined, scope === 'all').order('queued_at', { ascending: false }).order('id').range(offset, offset + 999)
      if (error) throw new Error(error.message)
      list.push(...((data || []) as unknown as MessageLog[]))
      if (!data || data.length < 1000) break
    }
    if (!list.length) return 'There are no messages for this selection.'
    void supabase.rpc('log_school_admin_event', { p_school_id: schoolId, p_action: 'sms.history_exported', p_module: 'SMS', p_entity_type: 'sms_message_logs', p_details: { rows: list.length, scope, from: scope === 'all' ? null : f.from, to: scope === 'all' ? null : f.to } })
    if (list.length >= LIMIT) notify('warning', 'The document has the latest 5,000 messages. Choose a shorter period for older ones.')
    return tableDoc({
      title: 'SMS history', fileName: 'SMS history' + (scope === 'all' ? '' : ' ' + f.from + ' to ' + f.to),
      filters: scope === 'all' ? 'All messages' : [f.from + ' to ' + f.to, describeFilters(fields)].filter(Boolean).join(' · '),
      head: ['Date and time', 'Recipient', 'Student', 'Adm. no.', 'Class', 'Category', 'Template', 'Provider message ID', 'Status', 'Failure reason', 'Message'],
      widths: [13, 13, 14, 10, 10, 11, 12, 14, 10, 12, 26],
      rows: list.map(r => [fmtDateTime(r.queued_at), r.recipient_phone, r.student_name, r.admission_number, [r.standard_name, r.section_name].filter(Boolean).join(' '), CATEGORY_LABEL[r.category as keyof typeof CATEGORY_LABEL] || r.category, r.template_name, r.provider_message_id, r.status + (r.is_simulated ? ' (simulated)' : ''), r.failure_reason, r.rendered_text]),
    })
  }
  return <div className="ax-stack">
    <section className="sms-stat-grid sms-stat-grid-small">
      <div className="sms-stat"><div><small>Total SMS sent</small><b>{fmtNumber(summary.sent)}</b></div></div>
      <div className="sms-stat"><div><small>Delivered</small><b>{fmtNumber(summary.delivered)}</b></div></div>
      <div className="sms-stat"><div><small>Failed</small><b>{fmtNumber(summary.failed)}</b></div></div>
      <div className="sms-stat"><div><small>Pending</small><b>{fmtNumber(summary.pending)}</b></div></div>
      <div className="sms-stat"><div><small>SMS credits (period)</small><b>{fmtNumber(summary.credits)}</b></div></div>
      <div className="sms-stat"><div><small>Estimated cost</small><b>{rate === null ? '—' : fmtMoney(summary.credits * rate)}</b><span>{rate === null ? 'Set your rate in Usage' : 'Provider charge, excl. taxes'}</span></div></div>
    </section>
    <section className="ax-card ax-stack">
      <div className="ax-card-head"><div><h3><History size={15} /> SMS history</h3><p className="ax-muted">Every SMS this school queued, with its provider status. Times are IST.</p></div>
        <div className="ax-row-actions"><button className="secondary-action ax-compact" onClick={() => load()}><RefreshCw size={13} /> Refresh</button>
          <FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'sms', label: 'SMS history', build }]}/></div></div>
      <div className="ax-table-wrap"><table className="ax-table sms-history-table">
        <thead><tr><th>Date & time</th><th>Recipient</th><th>Student</th><th>Adm. no.</th><th>Category</th><th>Template</th><th>Provider message ID</th><th>Status</th><th>Failure reason</th></tr></thead>
        <tbody>{loading && !rows.length ? <tr><td colSpan={9} className="ax-muted">Loading…</td></tr> : rows.length === 0 ? <tr><td colSpan={9} className="ax-muted">No SMS in this period.</td></tr>
          : rows.map(r => <Fragment key={r.id}>
            <tr onClick={() => setOpen(open === r.id ? null : r.id)} className="sms-row">
              <td className="ax-nowrap">{fmtDateTime(r.queued_at)}</td><td className="ax-mono ax-nowrap">{r.recipient_phone}</td><td>{r.student_name || '—'}</td><td className="ax-mono ax-nowrap">{r.admission_number || "—"}</td>
              <td>{CATEGORY_LABEL[r.category as keyof typeof CATEGORY_LABEL] || r.category}</td><td>{r.template_name || '—'}</td><td className="ax-mono sms-ellipsis">{r.provider_message_id || '—'}</td>
              <td><span className={'sms-pill sms-pill-' + STATUS_TONE[r.status]}>{r.status}</span>{r.is_simulated && <span className="sms-sim-badge">SIMULATED</span>}</td><td className="sms-ellipsis">{r.failure_reason || ''}</td>
            </tr>
            {open === r.id && <tr className="sms-row-detail"><td colSpan={9}><div className="sms-preview"><small>Message ({r.segments} SMS part{r.segments > 1 ? 's' : ''}) · sender {r.sender_header || '—'} · {r.event_key}</small><p>{r.rendered_text || '(not rendered: ' + (r.failure_reason || 'blocked') + ')'}</p>
              <span>Submitted {fmtDateTime(r.submitted_at)} · Delivered {fmtDateTime(r.delivered_at)} · Failed {fmtDateTime(r.failed_at)}{r.credits !== null ? ` · ${r.credits} credit(s)` : ''}</span></div></td></tr>}
          </Fragment>)}</tbody>
      </table></div>
      <div className="sms-pager"><span className="ax-muted ax-small">{fmtNumber(total)} message(s)</span>
        <button className="ax-icon-button" disabled={page === 0} onClick={() => { setPage(page - 1); void load(page - 1) }} aria-label="Previous page"><ChevronLeft size={16} /></button>
        <span className="ax-small">Page {page + 1} of {Math.max(1, Math.ceil(total / PAGE))}</span>
        <button className="ax-icon-button" disabled={(page + 1) * PAGE >= total} onClick={() => { setPage(page + 1); void load(page + 1) }} aria-label="Next page"><ChevronRight size={16} /></button></div>
    </section>
  </div>
}
