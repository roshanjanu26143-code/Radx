import { useEffect, useState } from 'react'
import { Copy, Eye, MapPin, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { floorName } from '../school-design/geometry'
import { useDesign } from '../school-design/store'
import { cameraState, errorText, PLACE, placeText, PROBLEM, rpc, type Camera, type CameraLocation, type Place } from './api'
import { focusCamera, locationOf, nextCode, previewCamera, pickedCamera, saveLocation, useCctv } from './cctv'
import { can, refreshCameras, useSafety } from './store'

export const StateTag = ({ c }: { c: Camera }) => { const s = cameraState(c); return <span className={'cs-tag ' + s.tone}><i aria-hidden/>{s.text}</span> }

/** Right side of the CCTV view: camera list, and the settings of the chosen camera. Used in School Design and in Camera Locations. */
export default function CctvPanel({ schoolId, editable, onManage }: { schoolId: string; editable: boolean; onManage?: () => void }) {
  const list = useSafety(s => s.list), error = useSafety(s => s.listError), access = useSafety(s => s.access), { picked, placing, coverage, draft, adding, busy, hot, set } = useCctv()
  const [q, setQ] = useState('')
  const camera = list?.cameras.find(c => c.id === picked)
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') useCctv.setState({ placing: null }) }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [])
  if (!list) return <aside className="cs cs-side"><p>{error || 'Loading cameras…'}</p></aside>
  const shown = list.cameras.filter(c => (c.code + ' ' + c.name + ' ' + placeText(c.location)).toLowerCase().includes(q.toLowerCase()))
  const missing = list.cameras.filter(c => c.location.state !== 'ok')
  return <aside className="cs cs-side" aria-label="CCTV cameras">
    {placing && <div className="cs-note warn" role="status"><MapPin size={17}/><div><b>Click the plan where the camera hangs</b><p>Choose the floor below the plan first. Esc cancels.</p></div></div>}
    {hot && <div className="cs-note bad" role="status"><TriangleAlert size={17}/><div><b>Incident place</b><p>{placeText({ ...hot.at })}</p>{hot.at.state !== 'ok' && <p><b>{hot.at.state === 'missing' ? 'This camera has no place in School Design.' : 'The plan was changed after this camera was placed.'}</b> Check its position.</p>}<button type="button" className="cs-link" onClick={() => set({ hot: null })}>Stop highlighting</button></div></div>}
    {camera ? <CameraSettings key={camera.id} schoolId={schoolId} c={camera} at={locationOf(camera, draft)} all={list.cameras} editable={editable} busy={busy}/> : <>
      <div className="cs-spread"><h3>Cameras</h3>{editable && can(access, 'register_cameras') && !adding && <button type="button" className="cs-btn" onClick={() => set({ adding: true })}><Plus size={15}/> Add</button>}</div>
      {adding && <AddCamera schoolId={schoolId} first={nextCode(list.cameras)} onDone={id => { set({ adding: false }); if (id) { useDesign.getState().set({ view: '2d', walk: null, viewFrom: null }); set({ placing: id }) } }}/>}
      <label className="cs-check"><input type="checkbox" checked={coverage} onChange={e => set({ coverage: e.target.checked })}/><span>Show what each camera sees</span></label>
      {editable && missing.length > 0 && <div className="cs-note warn"><TriangleAlert size={17}/><div><b>{missing.length} without a valid place</b><p>Alerts from them cannot say where something happened.</p></div></div>}
      {list.cameras.length > 6 && <input type="search" className="cs-select" placeholder="Find a camera" aria-label="Find a camera" value={q} onChange={e => setQ(e.target.value)}/>}
      <ul className="cs-camlist">{shown.map(c => <li key={c.id}><button type="button" onClick={() => { set({ picked: c.id }); focusCamera(c.location) }}><div><b>{c.code}</b> {c.name}<small>{placeText(c.location)}{c.location.state === 'outdated' && ' (check position)'}</small></div><StateTag c={c}/></button></li>)}</ul>
      {!list.cameras.length && !adding && <div className="cs-empty"><b>No cameras yet</b>{editable ? 'Add a camera here to plan its place, or connect one in Camera Management.' : 'The school Admin has not added cameras.'}</div>}
      {onManage && can(access, 'register_cameras') && <button type="button" className="cs-link" onClick={onManage}>Open Camera Management</button>}
    </>}
  </aside>
}

function AddCamera({ schoolId, first, onDone }: { schoolId: string; first: string; onDone: (id?: string) => void }) {
  const [code, setCode] = useState(first), [name, setName] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try { const r = await rpc<{ id: string }>('safety_save_camera', { p_school_id: schoolId, p_camera: { code, name } }); await refreshCameras(schoolId); onDone(r.id) } catch (x) { setError(errorText(x)); setBusy(false) }
  }
  return <form className="cs-stack" onSubmit={add}>
    <label className="cs-field">Camera ID<input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="CAM-012" required maxLength={24}/><small>Must be different for each camera.</small></label>
    <label className="cs-field">Camera name<input value={name} onChange={e => setName(e.target.value)} placeholder="Second corridor" required maxLength={60} autoFocus/></label>
    {error && <p className="cs-note bad" role="alert">{error}</p>}
    <div className="cs-row"><button className="cs-btn is-solid" disabled={busy}>Add and place</button><button type="button" className="cs-btn" onClick={() => onDone()}>Cancel</button></div>
  </form>
}

function CameraSettings({ schoolId, c, at, all, editable, busy }: { schoolId: string; c: Camera; at: CameraLocation; all: Camera[]; editable: boolean; busy: boolean }) {
  const set = useCctv(s => s.set), design = useDesign(s => s.design)
  const [copy, setCopy] = useState(false), [to, setTo] = useState<string[]>([]), placed = at.x != null
  const change = (p: Partial<CameraLocation>, save = false) => { const next = { ...at, ...p }; if (save) { const now = pickedCamera(); if (now) void saveLocation(schoolId, now, next) } else set({ draft: { id: c.id, at: next } }) }
  const slider = (label: string, key: 'rotation' | 'fov' | 'range_m' | 'mount_height', min: number, max: number, step: number, unit: string) => <label className="cs-field">{label}: {at[key]}{unit}
    <input type="range" min={min} max={max} step={step} value={at[key] ?? min} disabled={!editable || busy} onChange={e => change({ [key]: Number(e.target.value) })} onPointerUp={e => change({ [key]: Number(e.currentTarget.value) }, true)} onKeyUp={e => change({ [key]: Number(e.currentTarget.value) }, true)}/></label>
  const problem = c.status !== 'online' && c.status_code ? PROBLEM[c.status_code] : null
  const room = design.rooms.find(r => r.id === at.room_id), b = design.buildings.find(x => x.id === at.building_id)
  const doCopy = async () => { try { const n = await rpc<number>('safety_copy_config', { p_school_id: schoolId, p_from: c.id, p_to: to }); await refreshCameras(schoolId); useDesign.getState().notify(`Settings copied to ${n} camera${n === 1 ? '' : 's'}.`); setCopy(false); setTo([]) } catch (e) { useDesign.getState().notify(errorText(e)) } }
  return <>
    <button type="button" className="cs-link" onClick={() => set({ picked: null, draft: null })}>All cameras</button>
    <div><h3>{c.code} {c.name}</h3><div className="cs-row" style={{ marginTop: 6 }}><StateTag c={c}/>{c.open_incidents > 0 && <span className="cs-tag bad">{c.open_incidents} open</span>}</div>{problem && <p className="cs-small cs-muted" style={{ marginTop: 6 }}>{problem.title}. {problem.help}</p>}</div>
    {at.state === 'outdated' && <div className="cs-note warn"><TriangleAlert size={17}/><div><b>The plan changed</b><p>This position no longer fits its room or building. Drag the camera to the right place.</p></div></div>}
    {placed ? <>
      <dl className="cs-dl"><dt>Building</dt><dd>{b?.name ?? at.building_name ?? 'Campus grounds'}</dd><dt>Floor</dt><dd>{at.building_id ? floorName(at.level ?? 0) : '–'}</dd><dt>Place</dt><dd>{room ? [room.name, room.number].filter(Boolean).join(' ') : at.place_label || PLACE[at.place ?? 'corridor']}</dd></dl>
      {!at.room_id && <div className="cs-form"><label className="cs-field">Type of place<select value={at.place} disabled={!editable} onChange={e => change({ place: e.target.value as Place }, true)}>{(['corridor', 'staircase', 'entrance', 'outdoor', 'other'] as Place[]).filter(p => at.building_id ? p !== 'outdoor' : p !== 'corridor' && p !== 'staircase').map(p => <option key={p} value={p}>{PLACE[p]}</option>)}</select></label>
        <label className="cs-field">Name used in alerts<input defaultValue={at.place_label} disabled={!editable} maxLength={60} placeholder="Second corridor" onBlur={e => { if (e.target.value !== (at.place_label ?? '')) change({ place_label: e.target.value }, true) }}/></label></div>}
      {slider('Direction', 'rotation', 0, 355, 5, '°')}{slider('Viewing angle', 'fov', 20, 360, 5, '°')}{slider('Sees as far as', 'range_m', 2, 40, 1, ' m')}{slider('Height above floor', 'mount_height', 1, 8, 0.1, ' m')}
      {editable && <p className="cs-small cs-muted">Drag the camera to move it. Drag its round handle to turn it.</p>}
    </> : <p>This camera has no place on the plan yet.</p>}
    {placed && <button type="button" className="cs-btn" onClick={() => previewCamera(c)}><Eye size={15}/> See its view in 3D</button>}
    {editable && <div className="cs-row">
      <button type="button" className="cs-btn is-solid" onClick={() => { useDesign.getState().set({ view: '2d', walk: null, viewFrom: null }); set({ placing: c.id }) }}><MapPin size={15}/> {placed ? 'Place again' : 'Place on plan'}</button>
      {all.length > 1 && <button type="button" className="cs-btn" aria-expanded={copy} onClick={() => setCopy(!copy)}><Copy size={15}/> Copy settings</button>}
      {placed && <button type="button" className="cs-btn is-danger" disabled={busy} onClick={() => useDesign.getState().askConfirm(`${c.code} is taken off the plan. The camera stays registered, but its alerts will not show a place.`, () => void saveLocation(schoolId, c, null), { title: 'Remove from the plan?', confirmLabel: 'Remove' })}><Trash2 size={15}/> Remove</button>}
    </div>}
    {copy && <div className="cs-stack"><p className="cs-small">Copies viewing angle, distance, height and detection rules to:</p>{all.filter(x => x.id !== c.id).map(x => <label className="cs-check" key={x.id}><input type="checkbox" checked={to.includes(x.id)} onChange={e => setTo(e.target.checked ? [...to, x.id] : to.filter(i => i !== x.id))}/><span>{x.code} {x.name}</span></label>)}<button type="button" className="cs-btn is-solid" disabled={!to.length} onClick={() => void doCopy()}>Copy</button></div>}
  </>
}
