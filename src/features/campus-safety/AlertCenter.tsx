import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { BellRing, Camera, ChevronDown, ChevronUp, Info, MapPin, ShieldAlert, TriangleAlert, WifiOff } from 'lucide-react'
import { errorText, placeText, PRIORITY, rpc, STATUS, time, type Alert } from './api'
import { refreshAlerts, useSafety } from './store'
import './campus-safety.css'

type Go = (page: string) => void
const ICON = { critical: ShieldAlert, high: TriangleAlert, informational: Info }

/** Campus safety warning, on every page until an authorised person acknowledges it. */
export default function AlertCenter({ schoolId, isAdmin, onPage, onDesign }: { schoolId: string; isAdmin: boolean; onPage: Go; onDesign: () => void }) {
  const alerts = useSafety(s => s.alerts), offline = useSafety(s => s.alertsError)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const [full, setFull] = useState<Element | null>(() => document.fullscreenElement)  // an alert can arrive while a camera wall is already full screen
  useEffect(() => { const h = () => setFull(document.fullscreenElement); document.addEventListener('fullscreenchange', h); return () => document.removeEventListener('fullscreenchange', h) }, [])
  useEffect(() => { if (alerts.length < 2) setOpen(false) }, [alerts.length])
  if (!alerts.length) return null
  const top = alerts[0], urgent = top.priority !== 'informational', rest = alerts.length - 1

  const review = (a: Alert) => { useSafety.setState({ openIncident: a.id }); onPage('Incident Centre') }
  const camera = (a: Alert) => { useSafety.setState({ openCamera: a.camera_id }); onPage('Live CCTV Monitoring') }
  const design = (a: Alert) => { useSafety.setState({ openCamera: a.camera_id, openIncident: a.id }); if (isAdmin) onDesign(); else onPage('Camera Locations') }
  const acknowledge = async (a: Alert) => {
    setBusy(a.id); setError('')
    try { await rpc('safety_incident_action', { p_school_id: schoolId, p_incident_id: a.id, p_action: 'acknowledge' }); await refreshAlerts(schoolId) }
    catch (e) { setError(errorText(e)) } finally { setBusy('') }
  }
  const row = (a: Alert, main: boolean) => {
    const Icon = ICON[a.priority], onMap = a.camera_id && a.location_state !== 'missing' && (isAdmin || a.can_review)
    return <div className={'cs-alert-row is-' + a.priority + (main ? ' is-main' : '')} key={a.id}>
      <span className="cs-alert-icon"><Icon size={main ? 26 : 18} aria-hidden/></span>
      <div className="cs-alert-text">
        {main && <span className="cs-alert-kicker">{a.kind === 'health' ? 'Camera system notice' : 'Campus safety alert'} · {PRIORITY[a.priority]}{a.escalation_level > 0 && ' · Escalated'}</span>}
        {a.is_simulated && <span className="cs-sim">Simulation, not a real detection</span>}
        <strong>{a.title}</strong>
        <span className="cs-alert-meta">{a.kind === 'health' && !a.camera_id ? 'Safety gateway' : placeText(a)}{a.camera_code && <> · {a.camera_code}</>} · <time dateTime={a.detected_at}>{time(a.detected_at)}</time></span>
        {main && a.kind === 'detection' && <span className="cs-alert-meta">Status: <b>{a.status === 'escalated' ? 'Awaiting staff verification, escalated' : STATUS[a.status]}</b></span>}
      </div>
      <div className="cs-alert-actions">
        {a.can_review && <button type="button" className="cs-btn is-solid" onClick={() => review(a)}>Review alert</button>}
        {a.can_view_camera && !a.is_simulated && <button type="button" className="cs-btn" onClick={() => camera(a)}><Camera size={14} aria-hidden/> View camera</button>}
        {onMap && <button type="button" className="cs-btn" onClick={() => design(a)}><MapPin size={14} aria-hidden/> Open School Design</button>}
        {a.can_acknowledge && <button type="button" className="cs-btn" disabled={busy === a.id} onClick={() => void acknowledge(a)}>{busy === a.id ? 'Saving…' : a.kind === 'health' ? 'Mark as seen' : 'Acknowledge alert'}</button>}
        {!a.can_review && !a.can_acknowledge && main && a.kind === 'detection' && <span className="cs-alert-meta">School leaders have been alerted.</span>}
      </div>
    </div>
  }
  const body = <section className={'cs cs-alerts is-' + top.priority + (urgent ? ' is-pulsing' : '')} aria-label="Campus safety alerts">
    <div role={top.priority === 'critical' ? 'alert' : 'status'} key={top.id}>{row(top, true)}</div>
    {(rest > 0 || offline || error) && <div className="cs-alert-foot">
      {rest > 0 && <button type="button" className="cs-btn is-quiet" aria-expanded={open} onClick={() => setOpen(!open)}><BellRing size={14} aria-hidden/> {alerts.length} active alerts {open ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}</button>}
      {offline && <span><WifiOff size={13} aria-hidden/> No connection. This may be out of date.</span>}
      {error && <span role="alert">{error}</span>}
    </div>}
    {open && <div className="cs-alert-list">{alerts.slice(1).map(a => row(a, false))}</div>}
  </section>
  // in full screen only that element is visible, so the warning moves into it
  return full ? createPortal(<div className="cs-alert-float">{body}</div>, full) : body
}
