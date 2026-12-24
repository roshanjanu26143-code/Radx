import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { normalizeDesign } from '../school-design/persistence'
import Blueprint from '../school-design/scene/Blueprint'
import { LabelOverlay } from '../school-design/scene/Labels'
import Viewport from '../school-design/scene/Viewport'
import { isInside, useDesign } from '../school-design/store'
import type { SchoolDesign } from '../school-design/types'
import { ConfirmDialog, NavControls } from '../school-design/ui/CanvasChrome'
import InsideHud from '../school-design/ui/InsideHud'
import { FloorTabs } from '../school-design/ui/ToolRail'
import '../school-design/SchoolDesign.css'
import { errorText, rpc, type Incident } from './api'
import { Camera3DLayer, CameraPlanLayer } from './CameraLayer'
import CctvPanel from './CctvPanel'
import { focusCamera, previewNext, useCctv } from './cctv'
import { can, useCameras, useSafety } from './store'

/** Picks up "Open School Design" from an alert: right floor, camera and room highlighted. */
export function useIncidentFocus(schoolId: string, ready: boolean) {
  const cameras = useSafety(s => s.list?.cameras), wantCamera = useSafety(s => s.openCamera), wantIncident = useSafety(s => s.openIncident)
  useEffect(() => {
    if (!ready || !cameras || (!wantCamera && !wantIncident)) return
    useSafety.setState({ openCamera: null, openIncident: null })
    const camera = cameras.find(c => c.id === wantCamera)
    useCctv.setState({ picked: camera?.id ?? null, draft: null })
    if (camera) focusCamera(camera.location)
    if (wantIncident) void rpc<Incident>('safety_incident', { p_school_id: schoolId, p_incident_id: wantIncident }).then(i => {
      // the place saved with the incident, even if the camera was moved later
      const at = { ...i.location, state: i.location_now?.state === 'ok' ? i.location_state : i.location_now?.state ?? i.location_state, level: i.level ?? 0, building_name: i.building_name, floor_name: i.floor_name, place_name: i.place_name }
      useCctv.setState({ hot: { cameraId: i.camera_id ?? '', at, roomId: i.room_id } })
      if (at.x != null) focusCamera(at)
    }).catch(() => { /* no right to the record: the camera alone is shown */ })
  }, [ready, cameras, wantCamera, wantIncident, schoolId])
}

/** The school's own School Design as a map of its cameras. The building plan cannot be changed here. */
export default function CampusMap({ schoolId, onManage, onDesign }: { schoolId: string; onManage?: () => void; onDesign?: () => void }) {
  const access = useSafety(s => s.access), view = useDesign(s => s.view), toast = useDesign(s => s.toast), inside = useDesign(isInside), editable = can(access, 'edit_locations')
  const [state, setState] = useState<'loading' | 'ready' | 'none' | string>('loading')
  useCameras(schoolId)
  useEffect(() => {
    let on = true
    useCctv.setState({ picked: null, placing: null, draft: null, hot: null })
    rpc<{ design: SchoolDesign } | null>('safety_layout', { p_school_id: schoolId }).then(r => {
      if (!on) return
      if (!r?.design?.buildings?.length) { setState('none'); return }
      const st = useDesign.getState()
      st.load(normalizeDesign(r.design)); st.set({ mode: 'cctv', view: '2d', level: 0, tool: 'select', placing: null, benchEdit: false, inspect: null, presetNonce: Date.now() })
      setState('ready')
    }).catch(e => { if (on) setState(errorText(e)) })
    return () => { on = false }
  }, [schoolId])
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => useDesign.getState().set({ toast: '' }), 6000); return () => window.clearTimeout(t) }, [toast])
  useIncidentFocus(schoolId, state === 'ready')
  if (state === 'none') return <div className="cs-empty"><b>There is no School Design yet</b>Draw the buildings and rooms in School Design first. Camera places always come from there.{onDesign && <p><button type="button" className="cs-btn is-solid" onClick={onDesign}>Open School Design</button></p>}</div>
  if (state !== 'ready') return <div className="cs-empty" role="status">{state === 'loading' ? <><Loader2 size={18} className="sd-spin"/> Loading the school plan…</> : state}</div>
  return <div className="cs-map"><div className="sd-root is-cctv-mode"><div className="sd-body">
    <div className="sd-center"><div className={'sd-canvas' + (view === '2d' ? ' is-2d' : '')}>
      {view === '2d' ? <Blueprint layer={px => <CameraPlanLayer px={px} schoolId={schoolId} editable={editable}/>}/> : <Viewport><Camera3DLayer/></Viewport>}
      {view === '3d' && <LabelOverlay/>}
      <InsideHud onNext={previewNext}/>
      {!inside && <div className="sd-canvas-top" style={{ pointerEvents: 'auto' }}><div className="sd-segment" role="group" aria-label="2D or 3D">{(['2d', '3d'] as const).map(v => <button key={v} type="button" className={view === v ? 'is-active' : ''} aria-pressed={view === v} onClick={() => useDesign.getState().set({ view: v, ...(v === '3d' ? { preset: 'perspective' as const, presetNonce: Date.now() } : {}) })}>{v.toUpperCase()}</button>)}</div></div>}
      {!inside && <><NavControls/><FloorTabs canAdd={false}/></>}
      {toast && <div className="sd-toast" role="status">{toast}</div>}
    </div></div>
    <CctvPanel schoolId={schoolId} editable={editable} onManage={onManage}/>
  </div></div><ConfirmDialog/></div>
}
