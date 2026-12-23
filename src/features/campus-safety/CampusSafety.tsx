import { ShieldCheck } from 'lucide-react'
import { LockedFeature } from '../subscription/FeatureGate'
import { Analytics, Reports } from './Analytics'
import type { Camera } from './api'
import CampusMap from './CampusMap'
import Cameras from './Cameras'
import Incidents from './Incidents'
import Live from './Live'
import Overview from './Overview'
import Settings, { PushSwitch } from './Settings'
import { safetyPages, useSafety } from './store'
import { Head } from './ui'
import './campus-safety.css'

export type SafetyProps = { schoolId: string; schoolName: string; academicYear: string; page: string; isAdmin: boolean; planName: string; onPage: (page: string) => void; onDesign: () => void; onPlans: () => void; onSupport: () => void }
/** The Campus Safety pages. Rights come from the database; a page the person may not open is not rendered. */
export default function CampusSafety({ schoolId, schoolName, academicYear, page, isAdmin, planName, onPage, onDesign, onPlans, onSupport }: SafetyProps) {
  const access = useSafety(s => s.access), pages = safetyPages(access)
  const loaded = useSafety(s => s.loaded)
  if (!loaded) return <div className="cs cs-empty" role="status">Loading…</div>
  if (!access?.available) return <div className="cs"><Head title="Campus Safety"/><div className="cs-empty"><ShieldCheck size={22}/><b>{access ? 'Campus Safety is not switched on yet' : 'Campus Safety cannot be reached'}</b>{access ? 'RADX has not made it available to schools. No camera is connected and nothing is being watched.' : 'Check your internet and open the page again.'}{access && <p><button type="button" className="cs-btn" onClick={onSupport}>Ask RADX Support</button></p>}</div></div>
  if (!access.entitled && !access.active) return <LockedFeature feature="campus_safety.monitoring" planName={planName} isAdmin={isAdmin} onPlans={onPlans}/>
  if (!pages.includes(page)) return <div className="cs cs-empty"><ShieldCheck size={22}/><b>You do not have access to this page</b>Ask the school Admin.</div>
  const live = (id?: string) => { if (id) useSafety.setState({ openCamera: id }); onPage('Live CCTV Monitoring') }
  const map = (c?: Camera) => { if (c) useSafety.setState({ openCamera: c.id }); onPage('Camera Locations') }
  const design = (camera: string | null, incident: string) => { useSafety.setState({ openCamera: camera, openIncident: incident }); if (isAdmin && camera) onDesign(); else onPage('Camera Locations') }
  return <div className="cs">
    {page === 'Safety Overview' && <Overview schoolId={schoolId} go={onPage} pages={pages}><PushSwitch schoolId={schoolId}/></Overview>}
    {page === 'Live CCTV Monitoring' && <Live schoolId={schoolId} onMap={map}/>}
    {page === 'AI Detection Alerts' && <Incidents key="alerts" alertsOnly academicYear={academicYear} schoolId={schoolId} onLive={live} onDesign={design}/>}
    {page === 'Incident Centre' && <Incidents key="all" academicYear={academicYear} schoolId={schoolId} onLive={live} onDesign={design}/>}
    {page === 'Camera Management' && <Cameras academicYear={academicYear} schoolId={schoolId} onMap={map}/>}
    {page === 'Camera Locations' && <><Head title="Camera Locations" text="Where each camera hangs, on your School Design plan. Changes here never alter the buildings."/><CampusMap schoolId={schoolId} onManage={pages.includes('Camera Management') ? () => onPage('Camera Management') : undefined} onDesign={isAdmin ? onDesign : undefined}/></>}
    {page === 'Safety Analytics' && <Analytics academicYear={academicYear} schoolId={schoolId}/>}
    {page === 'Incident Reports' && <Reports academicYear={academicYear} schoolId={schoolId} schoolName={schoolName}/>}
    {page === 'Safety Settings' && <Settings schoolId={schoolId}/>}
  </div>
}
