import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { LifeBuoy, Send } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { formatDate, readableError, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }
type Message = { kind: 'reply' | 'school_message' | 'status'; body: string; created_at: string }
type SupportRequest = { id: string; request_no: string; category: string; title: string; description: string; priority: string; status: string; resolution: string | null; created_at: string; updated_at: string; messages: Message[] }

const CATEGORIES: [string, string][] = [
  ['technical_support', 'Technical support'], ['account_recovery', 'Account recovery'], ['platform_access', 'Platform access'],
  ['storage_extension', 'Storage extension'], ['subscription_upgrade', 'Subscription upgrade'], ['feature_request', 'Feature request'], ['other', 'Other'],
]
const label = (value: string) => value.replace(/_/g, ' ')

/** School Admin ↔ RADX support requests. Plan and storage changes keep using their own pages; this covers everything else. */
export default function RadxSupport({ schoolId, pushNotice }: Shared) {
  const [rows, setRows] = useState<SupportRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [form, setForm] = useState({ category: 'technical_support', title: '', description: '', priority: 'normal' })
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error: err } = await supabase.rpc('list_my_platform_requests', { p_school_id: schoolId })
    if (err) setError(readableError(err)); else { setError(''); setRows((data || []) as SupportRequest[]) }
    setLoading(false)
  }, [schoolId])
  useEffect(() => { void load() }, [load])

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true)
    const { data, error: err } = await supabase.rpc('submit_platform_request', { p_school_id: schoolId, p_category: form.category, p_title: form.title, p_description: form.description, p_priority: form.priority })
    setBusy(false)
    if (err) { pushNotice({ tone: 'error', title: 'Request not sent', body: readableError(err) }); return }
    pushNotice({ tone: 'success', title: 'Request sent to RADX', body: `Reference ${(data as { request_no?: string })?.request_no ?? ''}. You will see replies here.` })
    setForm({ category: 'technical_support', title: '', description: '', priority: 'normal' }); void load()
  }
  const sendReply = async (id: string) => {
    if (!reply.trim()) return
    setBusy(true)
    const { error: err } = await supabase.rpc('add_platform_request_message', { p_school_id: schoolId, p_request_id: id, p_body: reply })
    setBusy(false)
    if (err) { pushNotice({ tone: 'error', title: 'Message not sent', body: readableError(err) }); return }
    setReply(''); void load()
  }

  return <div className="ax-stack">
    <section className="ax-card">
      <div className="ax-card-head"><div><h3>Contact RADX support</h3><p className="ax-muted">Requests go to the RADX platform team. Plan and storage upgrades can also be requested from their own pages.</p></div><LifeBuoy size={20} /></div>
      <form className="ax-form-grid" onSubmit={submit}>
        <label>Category<select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Priority<select value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
        <label className="ax-span-2">Title<input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} required minLength={4} maxLength={160} /></label>
        <label className="ax-span-2">Details<textarea rows={4} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} maxLength={4000} placeholder="What happened, which page, and what you expected. Do not include passwords." /></label>
        <div className="ax-span-2 ax-row-actions"><button className="primary-action" disabled={busy || form.title.trim().length < 4}><Send size={15} />Send request</button></div>
      </form>
    </section>
    <section className="ax-card">
      <div className="ax-card-head"><div><h3>Your requests</h3><p className="ax-muted">Status and replies from RADX.</p></div></div>
      {loading ? <p className="ax-muted">Loading…</p> : error ? <p className="ax-error-text">{error}</p> : !rows.length ? <p className="ax-muted">No requests yet.</p> :
        <div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Reference</th><th>Title</th><th>Category</th><th>Status</th><th>Updated</th></tr></thead><tbody>
          {rows.map(row => [<tr key={row.id} className="ax-clickable" onClick={() => { setOpen(open === row.id ? null : row.id); setReply('') }}>
            <td className="ax-mono">{row.request_no}</td><td>{row.title}</td><td>{label(row.category)}</td><td><span className={'ax-status ax-status-' + row.status}>{label(row.status)}</span></td><td>{formatDate(row.updated_at, true)}</td></tr>,
            open === row.id && <tr key={row.id + '-detail'}><td colSpan={5}><div className="ax-stack">
              {row.description && <p style={{ whiteSpace: 'pre-wrap' }}>{row.description}</p>}
              {row.messages.map((m, i) => <div key={i} className="ax-detail-row"><b>{m.kind === 'reply' ? 'RADX' : m.kind === 'status' ? 'Status' : 'You'}</b> <span className="ax-muted">{formatDate(m.created_at, true)}</span><p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{m.body}</p></div>)}
              {row.resolution && <p><b>Resolution:</b> {row.resolution}</p>}
              {!['resolved', 'rejected', 'approved'].includes(row.status) && <div className="ax-row-actions"><textarea rows={2} value={reply} onChange={e => setReply(e.target.value)} maxLength={4000} placeholder="Add a message for RADX" style={{ flex: 1 }} /><button className="secondary-action" disabled={busy || !reply.trim()} onClick={() => sendReply(row.id)}>Send</button></div>}
            </div></td></tr>])}
        </tbody></table></div>}
    </section>
  </div>
}
