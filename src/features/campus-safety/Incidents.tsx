import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Camera as CameraIcon, MapPin } from 'lucide-react'
import { CHANNEL, dateTime, day, DELIVERY, errorText, media, placeText, PRIORITY, rpc, STATUS, type Incident, type IncidentRow, type Priority } from './api'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { incidentDoc, type ReportRow } from './documents'
import { can, refreshAlerts, useSafety } from './store'
import { Dialog, Head, Note, PriorityIcon, StatusTag } from './ui'

const FILTERS = [['open', 'All open'], ['waiting', 'Waiting for staff'], ['acknowledged', 'Acknowledged'], ['under_investigation', 'Under investigation'], ['confirmed', 'Confirmed by staff'], ['escalated', 'Escalated'], ['resolved', 'Resolved'], ['false_alert', 'False alerts'], ['closed', 'All closed'], ['', 'Everything']]

/** AI Detection Alerts shows what still needs a person; Incident Centre shows everything. */
export default function Incidents({ schoolId, academicYear, alertsOnly, onLive, onDesign }: { schoolId: string; academicYear: string; alertsOnly?: boolean; onLive: (cameraId: string) => void; onDesign: (cameraId: string | null, incidentId: string) => void }) {
  const wanted = useSafety(s => s.openIncident), newest = useSafety(s => s.alerts[0]?.id), count = useSafety(s => s.alerts.length)
  const [open, setOpen] = useState(''), [rows, setRows] = useState<IncidentRow[] | null>(null), [total, setTotal] = useState(0), [page, setPage] = useState(1), [error, setError] = useState('')
  const [f, setF] = useState({ status: alertsOnly ? 'open' : '', priority: '', search: '', kind: 'detection', from: '', to: '' }), exports = useSafety(s => can(s.access, 'export_reports'))
  useEffect(() => { if (wanted) { setOpen(wanted); useSafety.setState({ openIncident: null }) } }, [wanted])
  const load = useCallback(async () => {
    try { const r = await rpc<{ total: number; rows: IncidentRow[] }>('safety_incidents', { p_school_id: schoolId, p_filter: { ...Object.fromEntries(Object.entries({ ...f, from: f.from && f.from + 'T00:00:00+05:30', to: f.to && f.to + 'T23:59:59+05:30' }).filter(([, v]) => v)), limit: 25, page } }); setRows(r.rows); setTotal(r.total); setError('') } catch (e) { setError(errorText(e)) }
  }, [schoolId, f, page])
  useEffect(() => { if (open) return; const t = window.setTimeout(() => void load(), f.search ? 300 : 0), i = window.setInterval(() => void load(), 15_000); return () => { window.clearTimeout(t); window.clearInterval(i) } }, [load, open, newest, count, f.search])
  if (open) return <Detail key={open} schoolId={schoolId} id={open} onBack={() => setOpen('')} onLive={onLive} onDesign={onDesign}/>
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }); setPage(1) }
  const fields: FilterField[] = [{ key: 'search', label: 'Number, camera or place', type: 'search', value: f.search, onChange: search => set({ search }), placeholder: 'Search' }, { key: 'status', label: 'Status', value: f.status, onChange: status => set({ status }), options: (alertsOnly ? FILTERS.slice(0, 2) : [FILTERS[FILTERS.length - 1], ...FILTERS.slice(0, -1)]).map(([value, label]) => ({ value, label })) }, { key: 'priority', label: 'Priority', value: f.priority, onChange: priority => set({ priority }), options: [{ value: '', label: 'All' }, ...(Object.keys(PRIORITY) as Priority[]).map(p => ({ value: p, label: PRIORITY[p] }))] },
    ...(alertsOnly ? [] : [{ key: 'kind', label: 'Kind', value: f.kind, onChange: (kind: string) => set({ kind }), options: [{ value: 'detection', label: 'AI detections' }, { value: 'health', label: 'Camera problems' }] }, { key: 'from', label: 'From', type: 'date' as const, value: f.from, onChange: (from: string) => set({ from }) }, { key: 'to', label: 'To', type: 'date' as const, value: f.to, onChange: (to: string) => set({ to }) }])]
  // The report comes from the server, which checks the right to export and writes it to the access history.
  const build = async (scope: 'filtered' | 'all') => {
    if (f.kind === 'health' && scope === 'filtered') return 'Camera problems are not part of the incident report. Choose AI detections.'
    const to = scope === 'filtered' && f.to ? f.to : day(new Date()), from = scope === 'filtered' && f.from ? f.from : day(new Date(Date.parse(to) - 364 * 86400_000)), q = f.search.trim().toLowerCase()
    const list = (await rpc<ReportRow[]>('safety_report', { p_school_id: schoolId, p_from: from, p_to: to })).filter(r => (alertsOnly ? !r.closed_at : true) && (scope === 'all' || ((!f.priority || r.priority === f.priority) && (!q || [r.incident_no, r.title, r.camera_name, r.camera_code, placeText(r)].join(' ').toLowerCase().includes(q)) && (!f.status || (f.status === 'open' ? !r.closed_at : f.status === 'closed' ? !!r.closed_at : f.status === 'waiting' ? !r.closed_at && !r.acknowledged_at : r.status === f.status)))))
    return list.length ? incidentDoc(list, { title: alertsOnly ? 'Open safety alerts' : 'Campus safety incidents', academicYear, fileName: alertsOnly ? 'Open safety alerts' : 'Campus safety incidents', filters: [from + ' to ' + to, scope === 'filtered' ? describeFilters(fields.filter(x => !['from', 'to'].includes(x.key))) : ''].filter(Boolean).join(' · ') }) : 'No real detections for this selection. Simulations are never part of a report.'
  }
  return <>
    <Head title={alertsOnly ? 'AI Detection Alerts' : 'Incident Centre'} text={alertsOnly ? 'Open alerts that a person has to check. An alert is a sign from the camera, not proof.' : 'Every alert, what staff decided, and what was done.'}><FilterPanel schoolId={schoolId} fields={fields} documents={exports ? [{ id: 'incidents', label: alertsOnly ? 'Open alerts' : 'Incident report', build }] : []}/></Head>
    {error && <Note tone="bad">{error}</Note>}
    {!rows ? !error && <div className="cs-empty" role="status">Loading…</div> : !rows.length ? <div className="cs-empty"><b>{alertsOnly ? 'Nothing is waiting' : 'No incidents found'}</b>{alertsOnly ? 'New alerts appear here and at the top of every page.' : 'Change the filters to see more.'}</div> : <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>Priority</th><th>Incident</th><th>Place</th><th>Time</th><th>Status</th><th>Assigned to</th></tr></thead>
      <tbody>{rows.map(i => <tr key={i.id} data-open onClick={() => setOpen(i.id)}><td><span className="cs-row" style={{ flexWrap: 'nowrap' }}><PriorityIcon p={i.priority}/>{PRIORITY[i.priority]}</span></td><td><button type="button" className="cs-link" onClick={e => { e.stopPropagation(); setOpen(i.id) }}>{i.title}</button><div className="cs-small cs-muted">{i.incident_no}{i.event_count > 1 && ` · seen ${i.event_count} times`}</div>{i.is_simulated && <span className="cs-sim">Simulation</span>}</td><td>{placeText(i)}<div className="cs-small cs-muted">{i.camera_code}</div></td><td>{dateTime(i.detected_at)}</td><td><StatusTag i={i}/></td><td>{i.assigned_name ?? '–'}</td></tr>)}</tbody></table></div>}
    {total > 25 && <div className="cs-row" style={{ justifyContent: 'center', marginTop: 12 }}><button type="button" className="cs-btn" disabled={page < 2} onClick={() => setPage(page - 1)}>Previous</button><span>{page} of {Math.ceil(total / 25)}</span><button type="button" className="cs-btn" disabled={page * 25 >= total} onClick={() => setPage(page + 1)}>Next</button></div>}
  </>
}

const ACTION: Record<string, string> = { 'incident.acknowledge': 'Acknowledged', 'incident.investigate': 'Investigation started', 'incident.confirm': 'Confirmed by staff', 'incident.false_alert': 'Marked as a false alert', 'incident.resolve': 'Resolved', 'incident.reopen': 'Opened again', 'incident.escalate': 'Escalated', 'incident.assign': 'Assignment changed', 'incident.note': 'Note', 'incident.created': 'Alert raised', 'incident.staff_alerted': 'Staff alerted', 'evidence.stored': 'Evidence saved', 'evidence.viewed': 'Evidence opened', 'incident.escalated': 'Escalated, nobody acknowledged in time', 'incident.recovered': 'Working again', 'evidence.deleted': 'Evidence deleted' }
const actionText = (a: string) => ACTION[a] ?? (a.split('.').pop() ?? a).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
type Ask = { action: string; title: string; text: string; need: boolean; button: string }
const ASK: Record<string, Ask> = {
  confirm: { action: 'confirm', title: 'Confirm that this happened?', text: 'Only confirm after a member of staff has checked the place or the evidence. This does not accuse or punish anyone.', need: false, button: 'Confirm incident' },
  false_alert: { action: 'false_alert', title: 'Mark as a false alert?', text: 'Write what was really seen. It helps you to tune the detection settings.', need: true, button: 'Mark as false alert' },
  resolve: { action: 'resolve', title: 'Resolve the incident', text: 'Write what was done. Student names should only be added when the school’s rules allow it.', need: true, button: 'Resolve' },
  escalate: { action: 'escalate', title: 'Escalate to school leaders?', text: 'The escalation group is alerted again.', need: false, button: 'Escalate' },
  note: { action: 'note', title: 'Add a note', text: 'Notes are kept with the incident and cannot be changed later.', need: true, button: 'Save note' },
}
function Detail({ schoolId, id, onBack, onLive, onDesign }: { schoolId: string; id: string; onBack: () => void; onLive: (c: string) => void; onDesign: (c: string | null, i: string) => void }) {
  const access = useSafety(s => s.access)
  const [i, setI] = useState<Incident | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [ask, setAsk] = useState<Ask | null>(null), [note, setNote] = useState(''), [files, setFiles] = useState<Record<string, string>>({})
  const load = useCallback(async () => { try { setI(await rpc<Incident>('safety_incident', { p_school_id: schoolId, p_incident_id: id })) } catch (e) { setError(errorText(e)) } }, [schoolId, id])
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 15_000); return () => window.clearInterval(t) }, [load])
  const act = async (p_action: string, more: Record<string, unknown> = {}) => {
    setBusy(true); setError('')
    try { await rpc('safety_incident_action', { p_school_id: schoolId, p_incident_id: id, p_action, ...more }); setAsk(null); setNote(''); await Promise.all([load(), refreshAlerts(schoolId)]) } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  const openFile = async (evidence: string) => { setError(''); try { const r = await media<{ url: string }>({ action: 'evidence', school_id: schoolId, evidence_id: evidence }); setFiles(x => ({ ...x, [evidence]: r.url })) } catch (e) { setError(errorText(e)) } }
  const back = <button type="button" className="cs-btn is-quiet cs-noprint" onClick={onBack}><ArrowLeft size={16}/> Back to the list</button>
  if (!i) return <>{back}<div className="cs-empty" role="status">{error || 'Loading the incident…'}</div></>
  const closed = !!i.closed_at, ack = can(access, 'acknowledge'), conf = can(access, 'confirm') && i.kind === 'detection', res = can(access, 'resolve'), moved = i.location_now && i.location_now.state === 'outdated'
  return <>{back}
    <Head title={i.title} text={<>{i.incident_no} · {dateTime(i.detected_at)}</>}>
      {i.can_view_camera && i.camera_id && !i.is_simulated && <button type="button" className="cs-btn" onClick={() => onLive(i.camera_id!)}><CameraIcon size={15}/> View camera</button>}
      <button type="button" className="cs-btn" onClick={() => onDesign(i.camera_id, i.id)}><MapPin size={15}/> Open School Design</button>
    </Head>
    {i.is_simulated && <Note tone="warn" title="Simulation">This alert was made by the test function. No camera saw anything.</Note>}
    {i.location_state !== 'ok' && i.camera_code && <Note tone="warn" title="The place may be wrong">{i.location_state === 'missing' ? 'This camera has no place in School Design.' : 'School Design was changed after this camera was placed.'} Set its position in Camera Locations.</Note>}
    {i.location_state === 'ok' && moved && <Note tone="warn" title="The plan has changed since">The place below is where the camera was at the time of the incident.</Note>}
    {error && !ask && <Note tone="bad">{error}</Note>}
    <div className="cs-row cs-noprint" style={{ margin: '14px 0' }}>
      {!closed && ack && !i.acknowledged_at && <button type="button" className="cs-btn is-solid" disabled={busy} onClick={() => void act('acknowledge')}>Acknowledge</button>}
      {!closed && ack && i.kind === 'detection' && i.status !== 'under_investigation' && <button type="button" className="cs-btn" disabled={busy} onClick={() => void act('investigate')}>Start investigation</button>}
      {!closed && conf && i.status !== 'confirmed' && <button type="button" className="cs-btn" onClick={() => setAsk(ASK.confirm)}>Confirm incident</button>}
      {!closed && conf && <button type="button" className="cs-btn" onClick={() => setAsk(ASK.false_alert)}>False alert</button>}
      {!closed && res && <button type="button" className="cs-btn" onClick={() => setAsk(ASK.resolve)}>Resolve</button>}
      {!closed && ack && i.kind === 'detection' && <button type="button" className="cs-btn" onClick={() => setAsk(ASK.escalate)}>Escalate</button>}
      {ack && <button type="button" className="cs-btn" onClick={() => setAsk(ASK.note)}>Add note</button>}
      {closed && res && <button type="button" className="cs-btn" disabled={busy} onClick={() => void act('reopen')}>Open again</button>}
    </div>
    <div className="cs-cols" style={{ marginTop: 0 }}><div className="cs-stack" style={{ alignContent: 'start' }}>
      <div className="cs-card"><dl className="cs-dl">
        <dt>Status</dt><dd><StatusTag i={i}/></dd><dt>Priority</dt><dd>{PRIORITY[i.priority]}</dd><dt>Place</dt><dd>{placeText(i)}</dd><dt>Camera</dt><dd>{i.camera_code ? `${i.camera_code} ${i.camera_name}` : '–'}{!i.camera_exists && i.camera_code && ' (removed since)'}</dd>
        {i.kind === 'detection' && <><dt>AI confidence</dt><dd>{i.confidence == null ? '–' : Math.round(i.confidence * 100) + '%'} <span className="cs-muted cs-small">How sure the software is. It can be wrong.</span></dd><dt>Seen</dt><dd>{i.event_count} time{i.event_count > 1 ? 's' : ''}, last {dateTime(i.last_event_at)}</dd></>}
        <dt>Acknowledged</dt><dd>{i.acknowledged_at ? dateTime(i.acknowledged_at) : 'Not yet'}</dd><dt>Verified by staff</dt><dd>{i.confirmed_at ? dateTime(i.confirmed_at) : i.status === 'false_alert' ? 'No, false alert' : 'Not yet'}</dd>
        <dt>Assigned to</dt><dd>{i.assignees && !closed ? <select className="cs-select" aria-label="Assigned to" value={i.assigned_to ?? ''} disabled={busy} onChange={e => void act('assign', { p_assignee: e.target.value || null })}><option value="">Nobody</option>{i.assignees.map(a => <option key={a.user_id} value={a.user_id}>{a.name} ({a.role})</option>)}</select> : i.assigned_name ?? 'Nobody'}</dd>
        {i.resolution_notes && <><dt>Outcome</dt><dd>{i.resolution_notes}</dd></>}</dl></div>
      {i.kind === 'detection' && <div className="cs-card"><h3>Evidence</h3>{!i.evidence ? <p className="cs-muted">Your role does not open evidence.</p> : !i.evidence.length ? <p className="cs-muted">No recording was saved for this incident.</p> : <><p className="cs-small cs-muted">Each opening is written to the access history. Files are deleted automatically.</p><div className="cs-evidence">{i.evidence.map(v => <figure key={v.id}>
        {files[v.id] && (v.mime.startsWith('image') ? <img src={files[v.id]} alt="Picture saved at the time of the incident"/> : <video src={files[v.id]} controls controlsList="nodownload" playsInline/>)}
        <figcaption className="cs-spread"><span>{v.mime.startsWith('image') ? 'Picture' : 'Clip'}, {dateTime(v.captured_at)}<br/><span className="cs-muted">{v.status === 'deleted' ? 'Deleted' : v.status === 'uploading' ? 'Still uploading' : 'Kept until ' + dateTime(v.expires_at)}</span></span>{v.status === 'stored' && !files[v.id] && <button type="button" className="cs-btn" onClick={() => void openFile(v.id)}>Open</button>}</figcaption></figure>)}</div></>}</div>}
      {i.deliveries && i.deliveries.length > 0 && <div className="cs-card"><h3>Who was notified</h3><p className="cs-small cs-muted">“Delivered” is only shown when the app or the provider confirmed it.</p><div className="cs-table-wrap"><table className="cs-table" style={{ minWidth: 420 }}><thead><tr><th>Person</th><th>Channels</th></tr></thead><tbody>{i.deliveries.map((d, n) => <tr key={n}><td>{d.name}<div className="cs-small cs-muted">{d.role}{d.stage > 0 && `, escalation ${d.stage}`}</div></td><td>{d.channels.map(c => <div key={c.channel} className="cs-small"><b>{CHANNEL[c.channel]}:</b> {DELIVERY[c.status]}{c.reason && <span className="cs-muted"> ({c.reason})</span>}</div>)}</td></tr>)}</tbody></table></div></div>}
    </div>
    <div className="cs-card" style={{ alignSelf: 'start' }}><h3>History</h3><ul className="cs-list">{i.timeline.map((t, n) => <li key={n}><b>{actionText(t.action)}</b><div className="cs-small cs-muted">{dateTime(t.at)} · {t.actor}{t.from && t.to && t.from !== t.to && <> · {STATUS[t.to as keyof typeof STATUS] ?? t.to}</>}</div>{t.note && <div className="cs-small">{t.note}</div>}</li>)}</ul></div></div>
    {ask && <Dialog title={ask.title} onClose={() => { setAsk(null); setError('') }} footer={<><button type="button" className="cs-btn" onClick={() => setAsk(null)}>Cancel</button><button type="button" className="cs-btn is-solid" disabled={busy || ask.need && note.trim().length < 3} onClick={() => void act(ask.action, { p_note: note || null })}>{busy ? 'Saving…' : ask.button}</button></>}>
      <p>{ask.text}</p><label className="cs-field">{ask.need ? 'Note' : 'Note (optional)'}<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={2000}/></label>{error && <Note tone="bad">{error}</Note>}</Dialog>}
  </>
}
