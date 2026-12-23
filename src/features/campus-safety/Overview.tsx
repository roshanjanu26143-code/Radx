import { useEffect, useState, type ReactNode } from 'react'
import { ago, dateTime, errorText, placeText, rpc, type IncidentRow } from './api'
import { useSafety } from './store'
import { Head, Note, PriorityIcon, StatusTag } from './ui'

type Data = {
  cameras: Record<'total' | 'online' | 'offline' | 'not_connected' | 'connecting' | 'recording' | 'not_recording' | 'ai_running' | 'ai_unavailable' | 'no_location', number>; simulated_cameras: number
  gateways: { total: number; online: number; last_heartbeat_at: string | null }; connections: { total: number; errors: number }
  incidents: { open: number; waiting: number; critical: number; today: number; today_confirmed: number }; recent: IncidentRow[] | null
  health: { id: string; title: string; camera_name: string; camera_code: string; since: string }[]; usage: Record<string, { used: number; limit: number | null }> | null
}
export default function Overview({ schoolId, go, pages, children }: { schoolId: string; go: (p: string) => void; pages: string[]; children?: ReactNode }) {
  const [d, setD] = useState<Data | null>(null), [error, setError] = useState(''), access = useSafety(s => s.access), [resolved, setResolved] = useState<number | null>(null), seesIncidents = pages.includes('Incident Centre')
  useEffect(() => {
    let on = true
    const read = () => rpc<Data>('safety_overview', { p_school_id: schoolId }).then(x => { if (on) { setD(x); setError('') } }).catch(e => { if (on) setError(errorText(e)) })
    const load = () => { void read(); if (seesIncidents) void rpc<{ total: number }>('safety_incidents', { p_school_id: schoolId, p_filter: { status: 'resolved', limit: 1 } }).then(r => { if (on) setResolved(r.total) }).catch(() => undefined) }
    load(); const t = window.setInterval(load, 15_000)
    return () => { on = false; window.clearInterval(t) }
  }, [schoolId, seesIncidents])
  if (!d) return <div className="cs-empty" role="status">{error || 'Loading…'}</div>
  const c = d.cameras, has = (p: string) => pages.includes(p)
  const tile = (n: number | string, label: string, page: string, tone = '') => has(page) ? <button type="button" className={'cs-tile ' + tone} onClick={() => go(page)}><b>{n}</b><span>{label}</span></button> : <div className={'cs-tile ' + tone}><b>{n}</b><span>{label}</span></div>
  const monitoring: [string, string] = !access?.notice_accepted ? ['Not started', ''] : c.ai_running ? ['On, ' + c.ai_running + (c.ai_running === 1 ? ' camera' : ' cameras'), ''] : d.gateways.total && !d.gateways.online ? ['Stopped', 'bad'] : ['Off', '']
  const setup = [
    !access?.notice_accepted && { text: 'Confirm the privacy points. Nothing is watched or detected before that.', page: 'Safety Settings' },
    !d.gateways.total && { text: 'Add the safety gateway, the small computer that connects your cameras.', page: 'Camera Management' },
    !c.total && { text: 'Add your first camera.', page: 'Camera Management' },
    c.no_location > 0 && { text: `Place ${c.no_location} camera${c.no_location > 1 ? 's' : ''} on the School Design plan, so alerts can say where.`, page: 'Camera Locations' },
  ].filter(x => !!x)
  return <>
    <Head title="Safety Overview" text="The state of your cameras and alerts right now."/>
    {children}
    {error && <Note tone="warn" title="This may be out of date">{error}</Note>}
    {setup.length > 0 && <div className="cs-card" style={{ marginBottom: 16 }}><h3>To finish setup</h3><ul className="cs-list">{setup.map(s => <li key={s.text} className="cs-spread"><span>{s.text}</span>{has(s.page) && <button type="button" className="cs-btn" onClick={() => go(s.page)}>Open</button>}</li>)}</ul></div>}
    <div className="cs-tiles">
      {tile(d.incidents.open, 'Active alerts', 'AI Detection Alerts', d.incidents.open ? 'bad' : '')}
      {tile(d.incidents.waiting, 'Waiting for staff', 'AI Detection Alerts', d.incidents.waiting ? 'bad' : '')}
      {resolved !== null && tile(resolved, 'Resolved alerts', 'Incident Centre')}
      {tile(monitoring[0], 'Monitoring', 'Camera Management', monitoring[1])}
      {tile(c.total - c.not_connected, c.not_connected ? `Cameras connected, ${c.not_connected} not yet` : 'Cameras connected', 'Camera Management')}
      {tile(c.online, 'Active cameras', 'Live CCTV Monitoring')}
      {tile(c.offline, 'Offline cameras', 'Camera Management', c.offline ? 'bad' : '')}
      {tile(d.connections.errors, 'Connection errors', 'Camera Management', d.connections.errors ? 'bad' : '')}
    </div>
    <div className="cs-cols">
      <div className="cs-card"><div className="cs-spread"><h3>Latest incidents</h3>{has('Incident Centre') && <button type="button" className="cs-link" onClick={() => go('Incident Centre')}>All incidents</button>}</div>
        {d.recent?.length ? <ul className="cs-list">{d.recent.map(i => <li key={i.id}><button type="button" className="cs-item" onClick={() => { useSafety.setState({ openIncident: i.id }); go('Incident Centre') }}><PriorityIcon p={i.priority}/><div><b>{i.title}</b><span className="cs-small cs-muted">{placeText(i)} · {dateTime(i.detected_at)}{i.is_simulated && ' · Simulation'}</span></div><StatusTag i={i}/></button></li>)}</ul>
          : <p className="cs-muted">{d.recent ? 'No incidents so far.' : 'Your role does not open incidents.'}</p>}</div>
      <div className="cs-stack" style={{ alignContent: 'start' }}>
        <div className="cs-card"><h3>Camera problems</h3>{d.health.length ? <ul className="cs-list">{d.health.map(h => <li key={h.id}><b>{h.camera_code || 'Gateway'} {h.camera_name}</b><div className="cs-small cs-muted">{h.title} · since {ago(h.since)}</div></li>)}</ul> : <p className="cs-muted">No open camera problems.</p>}
          <dl className="cs-dl"><dt>Safety gateways online</dt><dd>{d.gateways.online} of {d.gateways.total}</dd><dt>Confirmed recording</dt><dd>{c.recording}</dd><dt>AI turned on but unavailable</dt><dd>{c.ai_unavailable}</dd><dt>Today</dt><dd>{d.incidents.today} detected, {d.incidents.today_confirmed} confirmed</dd><dt>Last gateway signal</dt><dd>{ago(d.gateways.last_heartbeat_at)}</dd></dl></div>
        {d.usage && <div className="cs-card"><h3>Plan usage</h3><dl className="cs-dl">{([['safety_cameras', 'Cameras', (v: number) => String(v)], ['safety_processing_hours_month', 'AI hours this month', (v: number) => String(Math.round(v))], ['safety_evidence_bytes', 'Evidence stored', (v: number) => (v / 1073741824).toFixed(1) + ' GB']] as const).map(([k, l, f]) => { const u = d.usage![k]; return u && <div key={k} style={{ display: 'contents' }}><dt>{l}</dt><dd>{f(Number(u.used))}{u.limit != null && ` of ${Number(u.limit) < 0 ? 'unlimited' : f(Number(u.limit))}`}</dd></div> })}</dl></div>}
      </div>
    </div>
  </>
}
