import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge } from '../common/DetailView'

type Terms = { price_paise: number; bus_limit: number | null; student_limit: number | null; gps_seconds: number; daily_announcements: number | null; daily_gps: number | null }
type Pack = Terms & { code: string; name: string; by_radx: boolean }
type Data = {
  package: Terms & { package_code: string; name: string; enforcement: 'monitor' | 'enforce'; paid_from: string | null; pending: (Terms & { package_code: string }) | null; pending_from: string | null; pending_name: string | null }
  usage: { buses: number; active_buses: number; students: number; announcements_today: number; gps_today: number; limits: { key: string; used: number; limit: number; percent: number }[]; percent: number }
  may_request: boolean; packages: Pack[]; request: { package_code: string; name: string; status: string; answer: string | null; created_at: string; price_paise: number } | null; charges: { month: string; name: string; amount_paise: number; status: string | null }[]
}
type Run = (fn: string, args: Record<string, unknown>, done?: string) => Promise<unknown>
const money = (p: number) => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }), num = (n: number | null) => n === null ? 'Unlimited' : n.toLocaleString('en-IN')
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }), month = (d: string) => new Date(d).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const LIMITS: [string, string, keyof Terms, (u: Data['usage']) => number][] = [['buses', 'Active buses', 'bus_limit', u => u.active_buses], ['students', 'Bus students', 'student_limit', u => u.students], ['announcements', 'Announcements today', 'daily_announcements', u => u.announcements_today], ['gps', 'GPS updates today', 'daily_gps', u => u.gps_today]]

export default function BusPackage({ schoolId, run, error, onBack }: { schoolId: string; run: Run; error: string; onBack: () => void }) {
  const [d, setD] = useState<Data | null>(null), [problem, setProblem] = useState(''), [ask, setAsk] = useState<Pack | null>(null), [note, setNote] = useState(''), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState(false)
  const load = useCallback(async () => { const { data, error: e } = await supabase.rpc('transport_package_overview', { p_school_id: schoolId }); if (e) setProblem(e.message); else { setD(data as Data); setProblem('') } }, [schoolId])
  useEffect(() => { void load() }, [load])
  const act = async (fn: string, args: Record<string, unknown>, done: string) => { setBusy(true); const ok = await run(fn, args, done); if (ok) { setAsk(null); setNote(''); setAgreed(false); await load() } setBusy(false) }
  if (!d) return <DetailView title="Transport package" back="Bus devices" onBack={onBack}>{problem ? <p className="pg-note is-error" role="alert">{problem} <button type="button" className="pg-view" onClick={() => void load()}>Try again</button></p> : <div className="pg-empty">Loading…</div>}</DetailView>
  const p = d.package, open = d.request?.status === 'pending'
  return <DetailView title="Transport package" subtitle={`${p.name}, ${p.price_paise ? money(p.price_paise) + ' a month' : 'no monthly price'}`} badge={d.usage.percent >= 100 ? <Badge tone="red">Limit reached</Badge> : d.usage.percent >= 80 ? <Badge tone="amber">Almost full</Badge> : <Badge tone="green">Active</Badge>} back="Bus devices" onBack={onBack}>
    {(error || problem) && <p className="pg-note is-error" role="alert">{error || problem}</p>}
    {d.usage.percent >= 80 && <p className="pg-note is-warn">{d.usage.percent >= 100 ? 'A limit of the package is reached.' : 'The package is almost full.'} {p.enforcement === 'enforce' ? 'Buses and bus students above the limit cannot be added.' : 'Nothing is blocked at present.'} The buses on the road keep running, and nothing extra is charged. {d.may_request ? 'Ask for a larger package below.' : 'The school Admin can ask for a larger package.'}</p>}
    {p.pending && p.pending_from && <p className="pg-note">From {day(p.pending_from)}: {p.pending_name}, {p.pending.price_paise ? money(p.pending.price_paise) + ' a month' : 'no monthly price'}.</p>}
    <h3 className="td-h">Use</h3><ul className="td-use">{LIMITS.map(([key, label, limit, used]) => { const max = p[limit] as number | null, n = used(d.usage), percent = max ? Math.round(n * 100 / max) : 0
      return <li key={key}><div><b>{label}</b><span>{num(n)}{max === null ? '' : ` of ${num(max)}`}</span></div>{max !== null && <div className="td-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)}><i className={percent >= 100 ? 'is-full' : percent >= 80 ? 'is-high' : ''} style={{ width: `${Math.min(100, percent)}%` }}/></div>}<small>{max === null ? 'No limit' : `${percent}% used`}</small></li> })}</ul>
    <p className="pg-hint">While driving, the phone in the bus sends its place {p.enforcement === 'enforce' ? `at most every ${p.gps_seconds} seconds` : 'as often as the tracking rules say'}. Announcements are spoken by the phones of the parents.</p>
    <h3 className="td-h">Packages</h3>
    {open && <p className="pg-note">You asked for {d.request!.name} on {day(d.request!.created_at)}. RADX answers here.{d.may_request && <> <button type="button" className="pg-view" disabled={busy} onClick={() => void act('transport_cancel_package_request', {}, 'Request taken back.')}>Take it back</button></>}</p>}
    {d.request?.status === 'rejected' && <p className="pg-note is-warn">RADX declined the request for {d.request.name}.{d.request.answer ? ' ' + d.request.answer : ''}</p>}
    <div className="td-packs">{d.packages.map(k => { const own = k.code === p.package_code
      return <section key={k.code} className={own ? 'is-own' : ''}><h4>{k.name}</h4><p className="td-price">{k.by_radx ? 'By agreement' : <>{money(k.price_paise)}<small> a month</small></>}</p>
        {k.by_radx ? <p>Limits and price are agreed with RADX.</p> : <ul><li>{num(k.bus_limit)} active {k.bus_limit === 1 ? 'bus' : 'buses'}</li><li>{num(k.student_limit)} bus students</li><li>A position every {k.gps_seconds} seconds</li><li>Voice in three languages</li></ul>}
        {own ? <b className="td-own">Your package</b> : d.may_request && !open && <button type="button" className="secondary-action" onClick={() => { setAsk(k); setAgreed(false) }}>Ask for {k.name}</button>}</section> })}</div>
    {!d.may_request && <p className="pg-hint">Only the school Admin can ask for another package.</p>}
    {ask && <div className="pg-box" role="group" aria-label={`Ask for ${ask.name}`}><h3 className="td-h" style={{ marginTop: 0 }}>Ask for {ask.name}</h3>
      <p>{ask.by_radx ? 'RADX contacts you to agree the limits and the price.' : `${money(ask.price_paise)} a month, on the RADX invoice of the school. A larger package starts when RADX approves it and is paid from the next month. A smaller one starts with the next month.`} No money is taken automatically.</p>
      <div className="pg-form"><label>Note for RADX (optional)<textarea rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)}/></label></div>
      <label className="td-check"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)}/> <span>{ask.by_radx ? 'I ask RADX for an offer' : 'I agree to this monthly price'}</span></label>
      <div className="pg-actions"><button type="button" className="primary-action" disabled={!agreed || busy} onClick={() => void act('transport_request_package', { p_code: ask.code, p_note: note, p_confirmed: true }, 'Request sent to RADX.')}>Send request</button><button type="button" className="secondary-action" onClick={() => setAsk(null)}>Cancel</button></div></div>}
    {d.charges.length > 0 && <><h3 className="td-h">Monthly charges</h3><ul className="td-events">{d.charges.map(c => <li key={c.month}><span>{month(c.month)}, {c.name}</span><small>{c.status === 'cancelled' ? 'Cancelled' : money(c.amount_paise)}</small></li>)}</ul><p className="pg-hint">They are part of the RADX invoices of the school.</p></>}
  </DetailView>
}
