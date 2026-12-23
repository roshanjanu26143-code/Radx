import { useEffect, useMemo, useRef, useState } from 'react'
import FilterPanel, { type FilterField } from '../common/FilterPanel'
import type { SchoolDoc } from '../documents'
import { incidentDoc, type ReportRow } from './documents'
import { dateTime, day, duration, errorText, placeText, PRIORITY, rpc, STATUS } from './api'
import { can, useSafety } from './store'
import { Head, Note } from './ui'

type Count = { detected: number; confirmed: number; false_alerts?: number }
type Data = {
  totals: { ai_detected: number; staff_confirmed: number; false_alerts: number; resolved: number; unresolved: number; ack_seconds: number | null; resolve_seconds: number | null; escalated: number }
  by_day: ({ day: string } & Count)[]; by_category: ({ category: string; name: string } & Count)[]; by_place: ({ building: string; floor: string | null } & Count)[]; cameras: { code: string; name: string; uptime: number | null; drops: number }[]
}
const back = (n: number) => day(new Date(Date.now() - n * 86400_000))
const RANGES = [['Today', 0, 0], ['Yesterday', 1, 1], ['Last 7 days', 6, 0], ['Last 30 days', 29, 0]] as const
function useRange() {
  const [name, setName] = useState<string>('Last 30 days'), [from, setFrom] = useState(() => back(29)), [to, setTo] = useState(() => back(0))
  const fields: FilterField[] = [{ key: 'period', label: 'Period', required: true, value: name, onChange: v => { setName(v); const r = RANGES.find(x => x[0] === v); if (r) { setFrom(back(r[1])); setTo(back(r[2])) } }, options: [...RANGES.map(r => r[0]), 'Custom'] },
    ...(name === 'Custom' ? [{ key: 'from', label: 'From', type: 'date' as const, required: true, value: from, onChange: (v: string) => { if (v) { setFrom(v); if (v > to) setTo(v) } } }, { key: 'to', label: 'To', type: 'date' as const, required: true, value: to, onChange: (v: string) => { if (v) { setTo(v); if (v < from) setFrom(v) } } }] : [])]
  return { from, to, fields, label: name + ', ' + short(from) + ' to ' + short(to) }
}
function useAnalytics(schoolId: string, from: string, to: string) {
  const [d, setD] = useState<Data | null>(null), [error, setError] = useState('')
  useEffect(() => { let on = true; rpc<Data>('safety_analytics', { p_school_id: schoolId, p_from: from, p_to: to }).then(x => { if (on) { setD(x); setError('') } }).catch(e => { if (on) setError(errorText(e)) }); return () => { on = false } }, [schoolId, from, to])
  return { d, error }
}
const Legend = () => <div className="cs-legend"><span><i style={{ background: 'var(--cs-bar)' }}/>Detected by AI</span><span><i style={{ background: 'var(--cs-bar2)' }}/>Confirmed by staff</span></div>
const nice = (n: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(1, n))); return Math.max(4, [1, 2, 4, 5, 10].map(k => k * p).find(v => v >= n) ?? n) }
const short = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function Days({ rows }: { rows: Data['by_day'] }) {
  const [hover, setHover] = useState<number | null>(null), [W, setW] = useState(640), box = useRef<HTMLDivElement>(null)
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width)))); if (box.current) o.observe(box.current); return () => o.disconnect() }, [])
  const  H = 190, L = 30, B = 22, max = nice(Math.max(...rows.map(r => r.detected))), step = (W - L) / rows.length, bw = Math.max(1.5, Math.min(18, (step - 4) / 2)), y = (v: number) => 8 + (H - B - 8) * (1 - v / max), every = Math.ceil(rows.length / Math.max(2, Math.floor(W / 80)))
  const bar = (x: number, v: number, fill: string) => { const top = y(v), r = Math.min(4, bw / 2, H - B - top); return v > 0 && <path d={`M${x} ${H - B}V${top + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${H - B}Z`} style={{ fill }}/> }
  const h = hover === null ? null : rows[hover]
  return <div className="cs-chart" ref={box} onPointerLeave={() => setHover(null)}><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Incidents for each day. The table below has the same numbers.">
    {[0, max / 2, max].map(v => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} stroke="var(--ax-border)"/><text x={L - 7} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
    {rows.map((r, i) => { const x = L + step * i + step / 2; return <g key={r.day}>{bar(x - bw - 1, r.detected, 'var(--cs-bar)')}{bar(x + 1, r.confirmed, 'var(--cs-bar2)')}{i % every === 0 && <text x={x} y={H - 5} textAnchor="middle">{short(r.day)}</text>}<rect x={L + step * i} y={0} width={step} height={H - B} fill={hover === i ? 'var(--ax-text)' : 'transparent'} fillOpacity={0.05} onPointerEnter={() => setHover(i)}/></g> })}
  </svg>{h && <div className="cs-tip" style={{ left: `${Math.min(86, Math.max(14, (L + step * hover! + step / 2) / W * 100))}%`, top: `${y(h.detected) / H * 100}%` }}><b>{short(h.day)}</b><br/>{h.detected} detected, {h.confirmed} confirmed</div>}</div>
}
const Bars = ({ rows }: { rows: ({ label: string } & Count)[] }) => { const max = Math.max(1, ...rows.map(r => r.detected)); return <div>{rows.map(r => <div className="cs-hbar" key={r.label} title={`${r.label}: ${r.detected} detected, ${r.confirmed} confirmed`}><span>{r.label}</span><span className="cs-num">{r.detected} <span className="cs-muted cs-small">/ {r.confirmed} confirmed</span></span><div><i style={{ width: `${r.detected / max * 100}%` }}/>{r.confirmed > 0 && <i style={{ width: `${r.confirmed / max * 100}%` }}/>}</div></div>)}</div> }
const falseRate = (c: Count) => c.detected ? Math.round((c.false_alerts ?? 0) / c.detected * 100) + '%' : '–'

export function Analytics({ schoolId, academicYear }: { schoolId: string; academicYear: string }) {
  const { from, to, fields, label } = useRange(), { d, error } = useAnalytics(schoolId, from, to)
  const build = (): SchoolDoc | string => !d ? 'The numbers are still loading.' : { title: 'Safety analytics', academicYear, filters: label, fileName: 'Safety analytics', sections: [{ name: 'Analytics', blocks: [
    { kind: 'facts', items: [['Detected by AI', d.totals.ai_detected], ['Confirmed by staff', d.totals.staff_confirmed], ['False alerts', d.totals.false_alerts], ['Still open', d.totals.unresolved], ['Typical time to acknowledge', duration(d.totals.ack_seconds)], ['Typical time to close', duration(d.totals.resolve_seconds)]] },
    ...([['Type', d.by_category.map(c => ({ ...c, label: c.name }))], ['Building and floor', d.by_place.map(c => ({ ...c, label: [c.building, c.floor].filter(Boolean).join(', ') }))], ['Day', d.by_day.filter(r => r.detected).map(c => ({ ...c, label: short(c.day) }))]] as [string, ({ label: string } & Count)[]][]).filter(x => x[1].length).map(([h, rows]) => ({ kind: 'table' as const, head: [h, 'Detected', 'Confirmed', 'False alerts'], rows: rows.map(r => [r.label, r.detected, r.confirmed, r.false_alerts ?? 0]) })),
    ...(d.cameras.length ? [{ kind: 'table' as const, head: ['Camera', 'Name', 'Online', 'Times lost'], rows: d.cameras.map(c => [c.code, c.name, c.uptime == null ? 'No data' : c.uptime + '%', c.drops]) }] : []),
  ] }] }
  const t = d?.totals, any = !!t?.ai_detected
  return <><Head title="Safety Analytics" text="An AI detection is only a sign. “Confirmed” means a member of staff checked it. Simulations are not counted."><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'analytics', label: 'Safety analytics', scopes: ['filtered'], build }]}/></Head><p className="cs-muted" style={{ margin: '0 0 12px' }}>{label}</p>
    {error && <Note tone="bad">{error}</Note>}
    {!d || !t ? !error && <div className="cs-empty" role="status">Loading…</div> : <>
      <div className="cs-tiles">{([[t.ai_detected, 'Detected by AI'], [t.staff_confirmed, 'Confirmed by staff'], [t.false_alerts, 'False alerts'], [t.unresolved, 'Still open'], [duration(t.ack_seconds), 'Typical time to acknowledge'], [duration(t.resolve_seconds), 'Typical time to close'], [t.escalated, 'Escalated']] as const).map(([v, l]) => <div className="cs-tile" key={l}><b>{v}</b><span>{l}</span></div>)}</div>
      {!any ? <div className="cs-empty"><b>No detections in this period</b>Choose a longer period, or check that AI detection is running on your cameras.</div> : <>
        <div className="cs-card" style={{ marginTop: 16 }}><h3>Incidents each day</h3><Legend/><Days rows={d.by_day}/><details style={{ marginTop: 8 }}><summary className="cs-small">Show as a table</summary><div className="cs-table-wrap" style={{ marginTop: 8 }}><table className="cs-table" style={{ minWidth: 360 }}><thead><tr><th>Day</th><th className="cs-num">Detected</th><th className="cs-num">Confirmed</th><th className="cs-num">False alerts</th><th className="cs-num">False share</th></tr></thead><tbody>{d.by_day.filter(r => r.detected).map(r => <tr key={r.day}><td>{short(r.day)}</td><td className="cs-num">{r.detected}</td><td className="cs-num">{r.confirmed}</td><td className="cs-num">{r.false_alerts}</td><td className="cs-num">{falseRate(r)}</td></tr>)}</tbody></table></div></details></div>
        <div className="cs-cols" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,340px),1fr))' }}><div className="cs-card"><h3>By type</h3><Legend/><Bars rows={d.by_category.map(c => ({ ...c, label: c.name }))}/></div><div className="cs-card"><h3>By building and floor</h3><Legend/><Bars rows={d.by_place.map(c => ({ ...c, label: [c.building, c.floor].filter(Boolean).join(', ') }))}/></div></div></>}
      {d.cameras.length > 0 && <div className="cs-card" style={{ marginTop: 16 }}><h3>Camera connection</h3><div className="cs-table-wrap"><table className="cs-table" style={{ minWidth: 380 }}><thead><tr><th>Camera</th><th className="cs-num">Online</th><th className="cs-num">Times lost</th></tr></thead><tbody>{d.cameras.map(c => <tr key={c.code}><td><b>{c.code}</b> {c.name}</td><td className="cs-num">{c.uptime == null ? 'No data' : c.uptime + '%'}</td><td className="cs-num">{c.drops}</td></tr>)}</tbody></table></div></div>}
    </>}
  </>
}

export function Reports({ schoolId, schoolName, academicYear }: { schoolId: string; schoolName: string; academicYear: string }) {
  const access = useSafety(s => s.access), { from, to, fields, label } = useRange(), [rows, setRows] = useState<ReportRow[] | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { setRows(null) }, [from, to])
  const title = `Campus safety report, ${short(from)} to ${short(to)}`
  const make = async () => { setBusy(true); setError(''); try { setRows(await rpc<ReportRow[]>('safety_report', { p_school_id: schoolId, p_from: from, p_to: to })) } catch (e) { setError(errorText(e)) } setBusy(false) }
  const sum = useMemo(() => rows && [['Detected by AI', rows.length], ['Confirmed by staff', rows.filter(r => r.confirmed).length], ['False alerts', rows.filter(r => r.status === 'false_alert').length], ['Still open', rows.filter(r => !r.closed_at).length]] as [string, number][], [rows])
  const build = async () => { const list = rows || await rpc<ReportRow[]>('safety_report', { p_school_id: schoolId, p_from: from, p_to: to }); setRows(list); return list.length ? incidentDoc(list, { title: 'Campus safety report', academicYear, filters: label, fileName: `Campus safety ${from} to ${to}` }) : 'No incidents in this period.' }
  if (!can(access, 'export_reports')) return <Note>Your role cannot open safety reports.</Note>
  return <><Head title="Incident Reports" text="For school leaders. Each report you make is written to the access history."><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'report', label: 'Incident report', scopes: ['filtered'], build }]}/></Head>
    <div className="cs-row cs-noprint" style={{ marginBottom: 14 }}><button type="button" className="cs-btn is-solid" disabled={busy} onClick={() => void make()}>{busy ? 'Making the report…' : 'Show report'}</button><span className="cs-muted">{label}</span></div>
    {error && <Note tone="bad">{error}</Note>}
    {rows && sum && <section className="cs-card"><h3>{title}</h3><p className="cs-muted">{schoolName}. AI detections are signs, not proof. Only incidents marked as confirmed were verified by staff.</p><div className="cs-tiles" style={{ marginBottom: 14 }}>{sum.map(([l, v]) => <div className="cs-tile" key={l}><b>{v}</b><span>{l}</span></div>)}</div>
      {rows.length ? <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>Number</th><th>Detected</th><th>What</th><th>Place</th><th>Status</th><th>Outcome</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{r.incident_no}</td><td>{dateTime(r.detected_at)}</td><td>{r.title}<div className="cs-small cs-muted">{PRIORITY[r.priority]}</div></td><td>{placeText(r)}<div className="cs-small cs-muted">{r.camera_code}</div></td><td>{STATUS[r.status]}</td><td>{r.resolution_notes ?? '–'}</td></tr>)}</tbody></table></div> : <p>No incidents in this period.</p>}</section>}
  </>
}
