import { useEffect, useState } from 'react'
import { BarChart3, Info } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fmtMoney, fmtNumber, rpc, type Overview, type UsageRow } from './api'
import type { Notify } from './SmsConnector'

export default function UsagePanel({ schoolId, overview, reload, notify }: { schoolId: string; overview: Overview | null; reload: () => Promise<void>; notify: Notify }) {
  const [rows, setRows] = useState<UsageRow[]>([])
  const [cost, setCost] = useState('')
  const [limit, setLimit] = useState('')
  const [low, setLow] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    supabase.from('sms_usage').select('*').eq('school_id', schoolId).order('month', { ascending: false }).limit(24).then(({ data }) => setRows((data || []) as UsageRow[]))
  }, [schoolId])
  useEffect(() => {
    setCost(overview?.cost_per_sms?.toString() ?? ''); setLimit(overview?.monthly_limit?.toString() ?? ''); setLow(overview?.low_balance_threshold?.toString() ?? '')
  }, [overview?.cost_per_sms, overview?.monthly_limit, overview?.low_balance_threshold])
  const rate = overview?.cost_per_sms ?? null
  const invalid = (cost && !(Number(cost) >= 0 && Number(cost) <= 100)) || (limit && !(Number.isInteger(Number(limit)) && Number(limit) >= 1)) || (low && !(Number(low) >= 0))
  const save = async () => {
    setSaving(true)
    try {
      await rpc('sms_save_settings', { p_school_id: schoolId, p_cost_per_sms: cost === '' ? null : Number(cost), p_monthly_limit: limit === '' ? null : Number(limit), p_low_balance: low === '' ? null : Number(low), p_sender_header_id: null })
      notify('success', 'Usage settings saved.'); await reload()
    } catch (e) { notify('error', (e as Error).message) } finally { setSaving(false) }
  }
  const month = overview?.month
  return <div className="ax-stack">
    <section className="sms-stat-grid">
      <div className="sms-stat"><div><small>Current month usage</small><b>{fmtNumber(month?.submitted ?? 0)}</b><span>{fmtNumber(month?.credits ?? 0)} SMS credits</span></div></div>
      <div className="sms-stat"><div><small>Total messages</small><b>{fmtNumber(overview?.totals.submitted ?? 0)}</b><span>All time</span></div></div>
      <div className="sms-stat"><div><small>Successful deliveries</small><b>{fmtNumber(overview?.totals.delivered ?? 0)}</b></div></div>
      <div className="sms-stat"><div><small>Failed messages</small><b>{fmtNumber(overview?.totals.failed ?? 0)}</b></div></div>
      <div className="sms-stat"><div><small>Provider balance</small><b>{overview?.balance === null || overview?.balance === undefined ? '—' : fmtNumber(overview.balance)}</b><span>From MSG91 when available</span></div></div>
      <div className="sms-stat"><div><small>Estimated cost this month</small><b>{rate === null ? '—' : fmtMoney((month?.credits ?? 0) * rate)}</b><span>Provider charge, excl. taxes</span></div></div>
    </section>
    <section className="ax-card ax-stack">
      <h3><BarChart3 size={15} /> Usage history</h3>
      <div className="ax-table-wrap"><table className="ax-table"><thead><tr><th>Month</th><th>Queued</th><th>Sent</th><th>Delivered</th><th>Failed</th><th>Blocked / cancelled</th><th>SMS credits</th><th>Estimated cost</th><th>Simulated</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={9} className="ax-muted">No SMS usage yet.</td></tr> : rows.map(r => <tr key={r.month}>
          <td>{new Date(r.month + 'T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</td><td>{fmtNumber(r.queued)}</td><td>{fmtNumber(r.submitted)}</td><td>{fmtNumber(r.delivered)}</td>
          <td>{fmtNumber(r.failed)}</td><td>{fmtNumber(r.cancelled)}</td><td>{fmtNumber(r.credits)}</td><td>{rate === null ? '—' : fmtMoney(r.credits * rate)}</td><td>{r.simulated ? fmtNumber(r.simulated) : ''}</td></tr>)}</tbody></table></div>
    </section>
    <section className="ax-card ax-stack">
      <h3>Cost estimate and alerts</h3>
      <div className="sms-explain-box"><Info size={16} /><div><p>SMS charges are set by your school's SMS provider and depend on the route (transactional or promotional), the number of SMS parts per message (160 characters, or 70 for regional languages) and taxes. RADX shows an <b>estimate</b> using the rate you enter. These charges are separate from your Acadamix subscription and are paid to your provider.</p></div></div>
      <div className="ax-form-grid">
        <label>Your rate per SMS credit (₹)<input inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} placeholder="e.g. 0.20" /></label>
        <label>Monthly SMS limit <small className="ax-muted">(optional; extra automated SMS are blocked)</small><input inputMode="numeric" value={limit} onChange={e => setLimit(e.target.value.replace(/\D/g, ''))} /></label>
        <label>Low balance alert below <small className="ax-muted">(optional; balance is checked every 6 hours)</small><input inputMode="decimal" value={low} onChange={e => setLow(e.target.value)} /></label>
      </div>
      <div className="ax-form-footer"><button className="primary-action" disabled={saving || !!invalid} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></div>
    </section>
  </div>
}
