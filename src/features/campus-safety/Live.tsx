import { useEffect, useMemo, useRef, useState } from 'react'
import { CameraOff, Expand, MapPin, Maximize2, Minimize2 } from 'lucide-react'
import { cameraState, errorText, placeText, PROBLEM, rpc, time, type Camera } from './api'
import { can, useCameras, useSafety } from './store'
import { Head, Note } from './ui'

/** Pictures from the gateway for the cameras on screen. The session ends by itself when the page closes. */
export function useFrames(schoolId: string, ids: string[]) {
  const [frames, setFrames] = useState<Record<string, { at: string; src: string }>>({}), [error, setError] = useState(''), key = ids.join()
  useEffect(() => {
    const list = key ? key.split(',') : []
    if (!list.length) return
    let on = true, t = 0, started = 0; const after: Record<string, string> = {}
    const step = async () => {
      if (document.visibilityState !== 'hidden') try {
        if (Date.now() - started > 20_000) { await rpc('safety_view_start', { p_school_id: schoolId, p_camera_ids: list }); started = Date.now() }
        const got = await rpc<Record<string, { at: string; jpeg: string }>>('safety_view_frames', { p_school_id: schoolId, p_camera_ids: list, p_after: after })
        if (!on) return
        setError('')
        const fresh = Object.entries(got); fresh.forEach(([id, f]) => { after[id] = f.at })
        if (fresh.length) setFrames(old => ({ ...old, ...Object.fromEntries(fresh.map(([id, f]) => [id, { at: f.at, src: 'data:image/jpeg;base64,' + f.jpeg }])) }))
      } catch (e) { if (on) setError(errorText(e)); started = 0 }
      if (on) t = window.setTimeout(() => void step(), 1000)
    }
    void step()
    return () => { on = false; window.clearTimeout(t); void rpc('safety_view_stop', { p_school_id: schoolId, p_camera_ids: list }).catch(() => undefined) }
  }, [schoolId, key])
  return { frames, error }
}
const LAYOUTS = [[1, '1'], [2, '2 × 2'], [3, '3 × 3'], [4, '4 × 4']] as const

export default function Live({ schoolId, onMap }: { schoolId: string; onMap: (c: Camera) => void }) {
  const { list, error } = useCameras(schoolId), wanted = useSafety(s => s.openCamera), access = useSafety(s => s.access)
  const [n, setN] = useState(() => { const v = Number(localStorage.getItem('acadamix-safety-grid')); return v >= 1 && v <= 4 ? v : 2 }), [q, setQ] = useState(''), [building, setBuilding] = useState(''), [floor, setFloor] = useState(''), [page, setPage] = useState(0), [single, setSingle] = useState(''), [full, setFull] = useState(false), [now, setNow] = useState(() => Date.now())
  const wall = useRef<HTMLDivElement>(null)
  useEffect(() => { if (wanted) { setSingle(wanted); useSafety.setState({ openCamera: null }) } }, [wanted])
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 2000), f = () => setFull(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => { window.clearInterval(t); document.removeEventListener('fullscreenchange', f) } }, [])
  const all = useMemo(() => (list?.cameras ?? []).filter(c => c.can_view && !c.is_simulated), [list])
  const buildings = [...new Set(all.map(c => c.location.building_name).filter(Boolean))] as string[], floors = [...new Set(all.filter(c => !building || c.location.building_name === building).map(c => c.location.floor_name).filter(Boolean))] as string[]
  const match = all.filter(c => (!building || c.location.building_name === building) && (!floor || c.location.floor_name === floor) && (c.code + ' ' + c.name + ' ' + placeText(c.location)).toLowerCase().includes(q.toLowerCase()))
  const one = all.find(c => c.id === single), size = one ? 1 : n, per = size * size, pages = Math.max(1, Math.ceil(match.length / per)), at = Math.min(page, pages - 1), shown = one ? [one] : match.slice(at * per, at * per + per)
  const { frames, error: feedError } = useFrames(schoolId, shown.filter(c => c.is_enabled && c.connection_id && access?.notice_accepted).map(c => c.id))
  if (!list) return <div className="cs-empty" role="status">{error || 'Loading cameras…'}</div>
  const cell = (c: Camera) => {
    const s = cameraState(c), f = frames[c.id], old = f ? now - +new Date(f.at) : Infinity, live = old < 15_000, problem = c.status_code ? PROBLEM[c.status_code] : null
    return <article className={'cs-feed' + (c.top_priority && c.top_priority !== 'informational' ? ' has-' + c.top_priority : '')} key={c.id} aria-label={c.code + ' ' + c.name}>
      {live ? <img src={f.src} alt={`Live picture from ${c.code}, ${placeText(c.location)}`}/> : <div className="cs-feed-msg"><CameraOff size={26} aria-hidden/><b>{!c.connection_id ? 'Not connected yet' : c.status === 'online' ? 'Waiting for the first picture' : problem?.title ?? s.text}</b>{c.status !== 'online' && problem && <span>{problem.help}</span>}</div>}
      <div className="cs-feed-top"><span className={'cs-tag' + (live ? ' live' : '')}><i aria-hidden/>{live ? 'Live ' + time(f.at) : s.text}</span>{c.open_incidents > 0 && <span className="cs-tag alert">{c.open_incidents} open alert{c.open_incidents > 1 ? 's' : ''}</span>}</div>
      <div className="cs-feed-bar"><div><b>{c.code} {c.name}</b><span>{placeText(c.location)}</span></div>
        {c.location.state === 'ok' && <button type="button" className="cs-feed-btn" onClick={() => onMap(c)} title="Show on the plan" aria-label="Show on the plan"><MapPin size={16}/></button>}
        <button type="button" className="cs-feed-btn" onClick={() => setSingle(one ? '' : c.id)} title={one ? 'Back to the grid' : 'Enlarge'} aria-label={one ? 'Back to the grid' : 'Enlarge'}>{one ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button></div>
    </article>
  }
  return <>
    <Head title="Live CCTV Monitoring" text="About one picture each second from the school gateway. Every viewing is written to the access history.">
      <div className="cs-row" role="group" aria-label="Grid size">{LAYOUTS.map(([v, l]) => <button key={v} type="button" className={'cs-btn' + (!one && n === v ? ' is-on' : '')} aria-pressed={!one && n === v} onClick={() => { setSingle(''); setN(v); setPage(0); localStorage.setItem('acadamix-safety-grid', String(v)) }}>{l}</button>)}</div>
      <button type="button" className="cs-btn" onClick={() => void (full ? document.exitFullscreen() : wall.current?.requestFullscreen?.())}><Expand size={15}/> Full screen</button>
    </Head>
    {!access?.notice_accepted && <Note tone="warn" title="Live view is off">The school Admin must confirm the privacy points in Safety Settings first.</Note>}
    {feedError && <Note tone="warn">{feedError}</Note>}
    {!one && <div className="cs-filters"><input type="search" placeholder="Search camera or place" aria-label="Search cameras" value={q} onChange={e => { setQ(e.target.value); setPage(0) }}/>
      <select aria-label="Building" value={building} onChange={e => { setBuilding(e.target.value); setFloor(''); setPage(0) }}><option value="">All buildings</option>{buildings.map(b => <option key={b}>{b}</option>)}</select>
      <select aria-label="Floor" value={floor} onChange={e => { setFloor(e.target.value); setPage(0) }}><option value="">All floors</option>{floors.map(b => <option key={b}>{b}</option>)}</select></div>}
    {shown.length ? <div className="cs-wall" ref={wall} style={{ ['--n' as string]: size === 1 ? 1 : Math.min(size, Math.max(2, Math.ceil(Math.sqrt(shown.length)))) }}>{shown.map(cell)}</div>
      : <div className="cs-empty"><b>{all.length ? 'No camera matches' : can(access, 'register_cameras') ? 'No cameras are connected' : 'You have no cameras to watch'}</b>{all.length ? 'Change the search or the filters.' : can(access, 'register_cameras') ? 'Add a camera in Camera Management.' : 'The school Admin decides which cameras each role can see.'}</div>}
    {pages > 1 && !one && <div className="cs-row" style={{ justifyContent: 'center', marginTop: 12 }}><button type="button" className="cs-btn" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</button><span>{at + 1} of {pages}</span><button type="button" className="cs-btn" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</button></div>}
  </>
}
