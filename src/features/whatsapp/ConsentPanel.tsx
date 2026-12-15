import { useCallback, useEffect, useState } from 'react'
import { Loader2, Save, UserCheck, UserX } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fmtDateTime, type Connection, type Consent } from './api'
import type { WaNotice } from './WhatsAppBusiness'

const CATEGORIES = ['utility', 'marketing', 'authentication', 'service'] as const

export default function ConsentPanel({ schoolId, conn, reload, setNotice }: { schoolId: string; conn: Connection | null; reload: () => Promise<void>; setNotice: (n: WaNotice) => void }) {
  const [mode, setMode] = useState<Connection['consent_mode']>(conn?.consent_mode || 'admission_consent')
  const [rates, setRates] = useState<Record<string, string>>(() => Object.fromEntries(CATEGORIES.map(c => [c, String(conn?.rate_card?.[c] ?? '')])))
  const [saving, setSaving] = useState(false)
  const [records, setRecords] = useState<Consent[]>([])
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')

  const loadRecords = useCallback(async () => {
    const { data, error } = await supabase.from('whatsapp_consent_records').select('*').eq('school_id', schoolId).order('recorded_at', { ascending: false }).limit(200)
    if (!error) setRecords((data || []) as Consent[])
  }, [schoolId])
  useEffect(() => { void loadRecords() }, [loadRecords])

  const savePrefs = async () => {
    setSaving(true)
    const card = Object.fromEntries(Object.entries(rates).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, v.trim()]))
    const { error } = await supabase.rpc('whatsapp_update_preferences', { p_school_id: schoolId, p_consent_mode: mode, p_rate_card: card })
    setSaving(false)
    if (error) setNotice({ tone: 'error', text: error.message }); else { setNotice({ tone: 'success', text: 'WhatsApp preferences saved.' }); await reload() }
  }
  const setConsent = async (status: 'opted_in' | 'opted_out') => {
    const { error } = await supabase.rpc('whatsapp_set_consent', { p_school_id: schoolId, p_phone: phone, p_status: status, p_note: note || null })
    if (error) { setNotice({ tone: 'error', text: error.message }); return }
    setNotice({ tone: 'success', text: status === 'opted_out' ? 'Number opted out. Queued messages to it were cancelled.' : 'Number marked as opted in.' })
    setPhone(''); setNote(''); await loadRecords()
  }

  return <div className="ax-stack">
    <div className="ax-grid-2">
      <section className="ax-card">
        <h3>Parent consent</h3>
        <p className="ax-muted">WhatsApp requires that parents agree to receive messages from the school. Opt-outs are always respected.</p>
        <label className="ax-check"><input type="radio" name="wa-consent" checked={mode === 'admission_consent'} onChange={() => setMode('admission_consent')} /> Consent collected at admission: message parent numbers recorded in Student Admission unless they opted out</label>
        <label className="ax-check"><input type="radio" name="wa-consent" checked={mode === 'explicit_opt_in'} onChange={() => setMode('explicit_opt_in')} /> Explicit opt-in only: message only numbers marked opted in below</label>
        <p className="ax-muted ax-small">Parents can reply STOP on WhatsApp to opt out and START to opt back in.</p>
      </section>
      <section className="ax-card">
        <h3>Estimated messaging charges</h3>
        <p className="ax-muted">Meta bills the school directly for delivered template messages. Acadamix only estimates. Enter Meta's current rate for India ({conn?.currency || 'INR'} per message).</p>
        <div className="ax-form-grid">{CATEGORIES.map(c => <label key={c}>{c[0].toUpperCase() + c.slice(1)}<input inputMode="decimal" value={rates[c]} onChange={e => setRates({ ...rates, [c]: e.target.value.replace(/[^0-9.]/g, '') })} /></label>)}</div>
        <p className="ax-muted ax-small">Defaults come from Meta's published India rates in 2026. Check developers.facebook.com/docs/whatsapp/pricing for current figures.</p>
      </section>
    </div>
    <div className="ax-form-footer"><button className="primary-action" disabled={saving} onClick={savePrefs}>{saving ? <Loader2 className="wa-spin" size={15} /> : <Save size={15} />} Save preferences</button></div>

    <section className="ax-card">
      <div className="ax-card-head"><div><h3>Opt-in and opt-out records</h3><p className="ax-muted">Record a parent's request. Changes are written to the Audit Log.</p></div></div>
      <div className="wa-filters">
        <label>Parent WhatsApp number<input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91 98765 43210" inputMode="tel" /></label>
        <label className="wa-grow">Note (optional)<input value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder="Requested by phone on 15 Dec" /></label>
        <div className="ax-inline-actions wa-end"><button className="secondary-action" disabled={phone.replace(/\D/g, '').length < 10} onClick={() => setConsent('opted_in')}><UserCheck size={15} /> Opt in</button><button className="ax-danger-button" disabled={phone.replace(/\D/g, '').length < 10} onClick={() => setConsent('opted_out')}><UserX size={15} /> Opt out</button></div>
      </div>
      <table className="ax-table"><thead><tr><th>Number</th><th>Status</th><th>Source</th><th>Note</th><th>Recorded</th></tr></thead><tbody>
        {records.length === 0 ? <tr><td colSpan={5} className="ax-muted">No records yet.</td></tr> : records.map(r => <tr key={r.id}>
          <td className="ax-mono">{r.phone}</td><td><span className={'wa-pill ' + (r.status === 'opted_out' ? 'wa-msg-failed' : 'wa-msg-delivered')}>{r.status.replace('_', ' ')}</span></td>
          <td>{r.source.replace('_', ' ')}</td><td className="ax-small">{r.note || '—'}</td><td className="ax-nowrap">{fmtDateTime(r.recorded_at)}</td></tr>)}
      </tbody></table>
    </section>
  </div>
}
