import { useState } from 'react'
import { MapPin, Pencil, Plus, Server, SlidersHorizontal, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '../../components/AppUI'
import { ago, cameraState, errorText, KIND, placeText, PROBLEM, rpc, type Camera, type Gateway } from './api'
import { StateTag } from './CctvPanel'
import Rules from './Rules'
import { can, useCameras, useSafety } from './store'
import { Dialog, Head, Note } from './ui'
import Wizard from './Wizard'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'

const REC = { recording: 'Recording', not_recording: 'Not recording', unknown: 'Not reported' }
const AI = { running: 'Running', off: 'Off', unavailable: 'Unavailable' }

export default function Cameras({ schoolId, academicYear, onMap }: { schoolId: string; academicYear: string; onMap: (c?: Camera) => void }) {
  const { list, error, reload } = useCameras(schoolId), access = useSafety(s => s.access), register = can(access, 'register_cameras')
  const [wizard, setWizard] = useState<Camera | 'new' | null>(null), [rules, setRules] = useState<Camera | null>(null), [pair, setPair] = useState<Gateway | 'new' | null>(null), [problem, setProblem] = useState('')
  const [search, setSearch] = useState(''), [state, setState] = useState(''), [building, setBuilding] = useState(''), [ai, setAi] = useState('')
  const [ask, setAsk] = useState<{ title: string; message: string; label: string; run: () => Promise<unknown> } | null>(null)
  if (!list) return <div className="cs-empty" role="status">{error || 'Loading cameras…'}</div>
  const aiText = (c: Camera) => c.ai_enabled ? c.is_simulated ? 'Simulated' : AI[c.ai_status] : 'Off', places = (key: 'state' | 'building') => [...new Set(list.cameras.map(c => key === 'state' ? cameraState(c).text : c.location.building_name || ''))].filter(Boolean).sort()
  const rows = list.cameras.filter(c => (!state || cameraState(c).text === state) && (!building || c.location.building_name === building) && (!ai || (aiText(c) === 'Off') === (ai === 'Off')) && [c.code, c.name, placeText(c.location)].some(v => v.toLowerCase().includes(search.trim().toLowerCase())))
  const fields: FilterField[] = [{ key: 'q', label: 'Camera or place', type: 'search', value: search, onChange: setSearch, placeholder: 'Search' }, { key: 'state', label: 'State', value: state, onChange: setState, options: [{ value: '', label: 'All' }, ...places('state')] }, { key: 'building', label: 'Building', value: building, onChange: setBuilding, options: [{ value: '', label: 'All' }, ...places('building')] }, { key: 'ai', label: 'AI detection', value: ai, onChange: setAi, options: [{ value: '', label: 'All' }, 'On', 'Off'] }]
  const cameraDoc = (scope: 'filtered' | 'all') => { const used = scope === 'all' ? list.cameras : rows; return used.length ? tableDoc({ title: 'Safety cameras', academicYear, filters: scope === 'all' ? undefined : describeFilters(fields), head: ['Camera', 'Name', 'Place', 'State', 'Recording', 'AI detection', 'Last connected'], rows: used.map(c => [c.code, c.name + (c.is_simulated ? ' (simulated)' : ''), placeText(c.location), cameraState(c).text, c.recording === 'external' ? REC[c.recording_status] : 'Not used', aiText(c), ago(c.last_connected_at)]) }) : 'There are no cameras for this selection.' }
  const doAsk = async () => { const a = ask!; setAsk(null); setProblem(''); try { await a.run() } catch (e) { setProblem(errorText(e)) } await reload() }
  const toggle = async (c: Camera) => { setProblem(''); try { await rpc('safety_save_camera', { p_school_id: schoolId, p_camera: { id: c.id, is_enabled: !c.is_enabled } }) } catch (e) { setProblem(errorText(e)) } await reload() }
  const limit = access?.limits?.safety_cameras
  return <>
    <Head title="Camera Management" text={limit != null && limit >= 0 ? `${list.cameras.filter(c => !c.is_simulated).length} of ${limit} cameras used in your plan.` : 'Connect your cameras and choose what each one detects.'}>
      <button type="button" className="cs-btn" onClick={() => onMap()}><MapPin size={15}/> Camera locations</button>{register && <button type="button" className="cs-btn is-solid" onClick={() => setWizard('new')}><Plus size={16}/> Add camera</button>}<FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'cameras', label: 'Camera list', build: cameraDoc }]}/>
    </Head>
    {(problem || error) && <Note tone="bad">{problem || error}</Note>}
    {register && <section className="cs-card" style={{ marginBottom: 16 }}><div className="cs-spread"><h3>Safety gateway</h3><button type="button" className="cs-btn" onClick={() => setPair('new')}><Plus size={15}/> Add gateway</button></div>
      <p className="cs-muted">A small computer inside the school that reads the cameras and runs the detection. Your cameras never have to be opened to the internet.</p>
      {list.gateways.length ? <ul className="cs-list">{list.gateways.map(g => <li key={g.id} className="cs-row"><Server size={18} aria-hidden/><div style={{ flex: 1, minWidth: 180 }}><b>{g.name}</b><div className="cs-small cs-muted">{g.status === 'pending' ? 'Waiting for the pairing code' : `Last signal ${ago(g.last_heartbeat_at)}`}{g.version && ` · version ${g.version}`}{g.engine?.detector ? ` · detector ${g.engine.detector}` : g.paired_at ? ' · no detection model loaded' : ''}</div>{g.status === 'online' && (g.engine?.seconds_behind ?? 0) > 1 && <Note tone="warn">This computer is too slow for its cameras, so alerts can come late or be missed. Use fewer cameras, a smaller video size in the camera, or a faster computer.</Note>}</div>
        <span className={'cs-tag ' + (g.status === 'online' ? 'good' : g.status === 'pending' ? 'warn' : 'bad')}><i aria-hidden/>{g.status === 'online' ? 'Online' : g.status === 'pending' ? 'Not paired' : 'Offline'}</span>
        <button type="button" className="cs-btn" onClick={() => setPair(g)}>{g.status === 'pending' ? 'New code' : 'Pair again'}</button>
        <button type="button" className="cs-btn is-danger" onClick={() => setAsk({ title: 'Remove ' + g.name + '?', message: 'It is signed out at once. Cameras that use it stop working until you connect them through another gateway.', label: 'Remove gateway', run: () => rpc('safety_revoke_gateway', { p_school_id: schoolId, p_gateway_id: g.id }) })} aria-label={'Remove ' + g.name}><Trash2 size={15}/></button></li>)}</ul> : <Note title="No gateway yet">Add one before you connect the first camera. You can already register planned cameras and place them on the plan.</Note>}
    </section>}
    {list.cameras.length > 0 && !rows.length ? <div className="cs-empty"><b>No camera matches the filter</b></div> : list.cameras.length ? <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>Camera</th><th>Place</th><th>State</th><th>Recording</th><th>AI detection</th><th>Last connected</th><th/></tr></thead><tbody>{rows.map(c => { const p = c.status_code && cameraState(c).tone === 'bad' ? PROBLEM[c.status_code] : null
      return <tr key={c.id}><td><b>{c.code}</b><div>{c.name}</div><div className="cs-small cs-muted">{c.is_simulated ? 'Simulated, no video' : c.connection_kind ? KIND[c.connection_kind] : 'No connection'}</div></td>
        <td>{placeText(c.location)}{c.location.state !== 'ok' && <div><button type="button" className="cs-link cs-small" onClick={() => onMap(c)}>{c.location.state === 'outdated' ? 'Check position' : 'Place on plan'}</button></div>}</td>
        <td><StateTag c={c}/>{p && <div className="cs-small cs-muted" style={{ maxWidth: 230 }}>{p.title}. {p.help}</div>}</td><td>{c.recording === 'external' ? REC[c.recording_status] : 'Not used'}</td><td>{c.ai_enabled ? c.is_simulated ? 'Simulated' : AI[c.ai_status] : 'Off'}</td><td>{ago(c.last_connected_at)}</td>
        <td><div className="cs-row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
          {can(access, 'configure_detection') && <button type="button" className="cs-btn" onClick={() => setRules(c)}><SlidersHorizontal size={14}/> Detection</button>}
          {register && <><button type="button" className="cs-btn" onClick={() => void toggle(c)}>{c.is_enabled ? 'Turn off' : 'Turn on'}</button><button type="button" className="cs-btn" onClick={() => setWizard(c)} aria-label={'Edit ' + c.code}><Pencil size={14}/></button>
          <button type="button" className="cs-btn is-danger" aria-label={'Delete ' + c.code} onClick={() => setAsk({ title: `Delete ${c.code}?`, message: 'The camera and its settings are removed. Past incidents keep the camera’s name and place.', label: 'Delete camera', run: () => rpc('safety_delete_camera', { p_school_id: schoolId, p_camera_id: c.id }) })}><Trash2 size={14}/></button></>}</div></td></tr> })}</tbody></table></div>
      : <div className="cs-empty"><b>No cameras yet</b>{register ? 'Add your first camera. If the school has none, you can plan where they should go.' : 'The school Admin adds cameras.'}</div>}
    {wizard && <Wizard schoolId={schoolId} edit={wizard === 'new' ? null : wizard} list={list} onPair={() => { setWizard(null); setPair('new') }} onClose={placed => { setWizard(null); void reload().then(() => { if (placed) onMap(placed) }) }}/>}
    {rules && <Dialog title={`Detection: ${rules.code} ${rules.name}`} onClose={() => setRules(null)}><Rules schoolId={schoolId} camera={rules}/></Dialog>}
    {pair && <Pair schoolId={schoolId} gateway={pair === 'new' ? null : pair} gateways={list.gateways} onClose={() => { setPair(null); void reload() }}/>}
    <ConfirmDialog open={!!ask} title={ask?.title ?? ''} message={ask?.message ?? ''} confirmLabel={ask?.label ?? ''} destructive onConfirm={() => void doAsk()} onCancel={() => setAsk(null)}/>
  </>
}

function Pair({ schoolId, gateway, gateways, onClose }: { schoolId: string; gateway: Gateway | null; gateways: Gateway[]; onClose: () => void }) {
  const [name, setName] = useState(gateway?.name ?? 'Main gateway'), [code, setCode] = useState<{ id: string; code: string; expires_at: string } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const make = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { setCode(await rpc('safety_pair_gateway', { p_school_id: schoolId, p_name: name, p_gateway_id: gateway?.id ?? null })) } catch (x) { setError(errorText(x)) } setBusy(false) }
  const done = code && gateways.find(g => g.id === code.id)?.status === 'online'
  return <Dialog title={gateway ? 'Pair ' + gateway.name + ' again' : 'Add a safety gateway'} onClose={onClose} footer={<><span/><button type="button" className="cs-btn" onClick={onClose}>{done ? 'Done' : 'Close'}</button></>}>
    {!code ? <form className="cs-stack" onSubmit={make}><p>The gateway is a computer that stays on at the school, on the same network as the cameras. Any PC with Linux or Docker works for a few cameras. More cameras need a stronger one or a graphics card.</p>{gateway?.paired_at && <Note tone="warn">Pairing again signs the old gateway out. Camera sign-ins must be entered again, because only the old gateway could open them.</Note>}
      <label className="cs-field">Gateway name<input value={name} onChange={e => setName(e.target.value)} minLength={2} maxLength={60} required/></label>{error && <Note tone="bad">{error}</Note>}<div><button className="cs-btn is-solid" disabled={busy}>Create pairing code</button></div></form>
      : done ? <Note tone="good" title="The gateway is connected">You can add cameras now.</Note> : <><p>1. Install the RADX safety gateway on the computer. The steps are in the installation guide that comes with it.</p><p>2. Run this command there within 30 minutes:</p><pre className="cs-pre">radx-safety pair {code.code}</pre><p>3. Then start it with <code>radx-safety run</code>.</p><div className="cs-code">{code.code}</div><p className="cs-muted" role="status">Waiting for the gateway… The code works once.</p></>}
  </Dialog>
}
