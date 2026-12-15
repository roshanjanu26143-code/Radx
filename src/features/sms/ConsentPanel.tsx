import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fmtDateTime, rpc, type Consent } from './api'
import type { Notify } from './SmsConnector'

export default function ConsentPanel({ schoolId, notify }: { schoolId: string; notify: Notify }) {
  const [rows, setRows] = useState<Consent[]>([])
  const [phone, setPhone] = useState('')
  const [scope, setScope] = useState<'all' | 'promotional'>('all')
  const [status, setStatus] = useState<'opted_out' | 'opted_in'>('opted_out')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const load = async () => { const { data } = await supabase.from('sms_consent_records').select('*').eq('school_id', schoolId).order('recorded_at', { ascending: false }).limit(500); setRows((data || []) as Consent[]) }
  useEffect(() => { void load() }, [schoolId])
  const ok = /^(\+?91)?[6-9][0-9]{9}$/.test(phone.replace(/[\s-]/g, ''))
  const save = async () => {
    setSaving(true)
    try { await rpc('sms_set_consent', { p_school_id: schoolId, p_phone: phone, p_scope: scope, p_status: status, p_notes: notes || null }); notify('success', 'Preference recorded.'); setPhone(''); setNotes(''); await load() }
    catch (e) { notify('error', (e as Error).message) } finally { setSaving(false) }
  }
  return <section className="ax-card ax-stack">
    <div><h3><ShieldCheck size={15} /> Consent and opt-out</h3>
      <p className="ax-muted">An <b>opt-out from all SMS</b> stops every automated SMS to that number, including already-queued ones. Promotional and explicit-consent templates are only sent to numbers with a recorded <b>opt-in</b>. Parent contact choices from Admission are always respected.</p></div>
    <div className="ax-form-grid">
      <label>Mobile number<input inputMode="tel" value={phone} aria-invalid={!!phone && !ok} onChange={e => setPhone(e.target.value)} placeholder="98765 43210" /></label>
      <label>Preference<select value={status + '|' + scope} onChange={e => { const [s, sc] = e.target.value.split('|'); setStatus(s as 'opted_out' | 'opted_in'); setScope(sc as 'all' | 'promotional') }}>
        <option value="opted_out|all">Opt out of all SMS</option><option value="opted_in|all">Remove opt-out (receive school SMS)</option>
        <option value="opted_in|promotional">Opt in to promotional / explicit-consent SMS</option><option value="opted_out|promotional">Opt out of promotional SMS</option></select></label>
      <label className="ax-span-2">Notes<input value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} placeholder="e.g. Parent request by phone on 15 Dec" /></label>
    </div>
    <div className="ax-row-actions"><button className="primary-action" disabled={!ok || saving} onClick={save}>{saving ? 'Saving…' : 'Record preference'}</button></div>
    <div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Number</th><th>Scope</th><th>Status</th><th>Source</th><th>Notes</th><th>Recorded</th></tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={6} className="ax-muted">No preferences recorded.</td></tr> : rows.map(r => <tr key={r.id}><td className="ax-mono">{r.phone}</td><td>{r.scope === 'all' ? 'All SMS' : 'Promotional'}</td>
        <td><span className={'sms-pill sms-pill-' + (r.status === 'opted_out' ? 'bad' : 'ok')}>{r.status === 'opted_out' ? 'Opted out' : 'Opted in'}</span></td><td>{r.source}</td><td>{r.notes || ''}</td><td>{fmtDateTime(r.recorded_at)}</td></tr>)}</tbody></table></div>
  </section>
}
