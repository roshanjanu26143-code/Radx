import { useEffect, useRef, useState } from 'react'
import { Cable, CircleCheck, HelpCircle, Loader2, Radio, Server, Video } from 'lucide-react'
import { floorName } from '../school-design/geometry'
import type { SchoolDesign } from '../school-design/types'
import { errorText, KIND, PROBLEM, rpc, seal, type Camera, type CameraList, type ConnectionKind } from './api'
import { can, useSafety } from './store'
import { Dialog, Note } from './ui'

type Choice = ConnectionKind | 'shared' | 'none' | 'sim'
type Test = { ok: boolean; code?: string; width?: number; height?: number; fps?: number; codec?: string; channels?: number; maker?: string; model?: string }
const STEPS = ['How it connects', 'Camera information', 'Connection details', 'Sign-in', 'Test the connection', 'Place in the school', 'Recording and AI', 'Check and activate']
const PORT = { onvif: 80, rtsp: 554, nvr: 554 }

/** Eight steps to register a camera, or to change one. Address and password are locked for the gateway in this browser and never shown again. */
export default function Wizard({ schoolId, edit, list, onPair, onClose }: { schoolId: string; edit: Camera | null; list: CameraList; onPair: () => void; onClose: (placeNext?: Camera) => void }) {
  const access = useSafety(s => s.access), sim = !!access?.simulation_enabled && access.role === 'Admin', place = can(access, 'edit_locations')
  const [step, setStep] = useState(edit ? 1 : 0), [choice, setChoice] = useState<Choice | ''>(edit ? edit.is_simulated ? 'sim' : edit.connection_id ? 'shared' : 'none' : ''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const gateways = list.gateways.filter(g => g.public_key)
  const [f, setF] = useState({ code: edit?.code ?? '', name: edit?.name ?? '', gateway: gateways[0]?.id ?? '', connection: edit?.connection_id ?? list.connections[0]?.id ?? '', channel: String(edit?.channel ?? 1), label: '', host: '', port: '', path: '', tls: false, username: '', password: '', building: edit?.location.building_id ?? '', floor: edit?.location.floor_id ?? '', room: edit?.location.room_id ?? '', recording: edit?.recording ?? 'none', ai: edit?.ai_enabled ?? true, exact: !edit })
  const set = (p: Partial<typeof f>) => setF(o => ({ ...o, ...p }))
  const [test, setTest] = useState<Test | null>(null), [design, setDesign] = useState<SchoolDesign | null>(null), alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { void rpc<{ design: SchoolDesign } | null>('safety_layout', { p_school_id: schoolId }).then(r => setDesign(r?.design ?? null)).catch(() => undefined) }, [schoolId])
  const direct = choice === 'onvif' || choice === 'rtsp' || choice === 'nvr', wired = direct || choice === 'shared', connection = list.connections.find(c => c.id === f.connection)
  const channelled = choice === 'nvr' || choice === 'shared' && connection?.kind !== 'rtsp'
  // planned and simulated cameras have nothing to connect
  const steps = wired ? [0, 1, 2, ...(direct ? [3] : []), 4, 5, 6, 7] : [0, 1, 5, ...(choice === 'sim' ? [6] : []), 7], index = steps.indexOf(step), b = design?.buildings.find(x => x.id === f.building), rooms = design?.rooms.filter(r => r.buildingId === f.building && r.floorId === f.floor) ?? []

  const missing = step === 0 ? !choice && 'Choose one option.' : step === 1 ? !/^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(f.code) ? 'Give the camera an ID of 2 to 24 letters and numbers, for example CAM-012.' : f.name.trim().length < 2 && 'Give the camera a name.'
    : step === 2 ? direct ? !f.gateway ? 'Pair a safety gateway first.' : !f.host.trim() ? 'Enter the address.' : choice === 'rtsp' && !f.path.trim() ? 'Enter the video path.' : false : !f.connection && 'Choose a connection.' : false
  const sealed = async () => {
    const g = gateways.find(x => x.id === f.gateway); if (!g?.public_key) throw new Error('Pair a safety gateway first.')
    // a full address was pasted: keep only the part that belongs in this field
    const host = f.host.trim().replace(/^[a-z]+:\/\//i, '').replace(/^.*@/, '').replace(/[/:].*$/, '')
    return seal(g.public_key, { host, port: Number(f.port) || PORT[choice as ConnectionKind], ...(choice !== 'onvif' && f.path.trim() ? { path: f.path.trim() } : {}), ...(f.username ? { username: f.username, password: f.password } : {}), tls: f.tls })
  }
  const runTest = async () => {
    setBusy(true); setError(''); setTest(null)
    try {
      const id = await rpc<string>('safety_test_connection', { p_school_id: schoolId, p_gateway_id: direct ? f.gateway : connection!.gateway_id, p_kind: direct ? choice : connection!.kind, p_channel: Number(f.channel) || 1, p_sealed: direct ? await sealed() : null, p_connection_id: direct ? null : f.connection })
      for (let n = 0; n < 60 && alive.current; n++) {
        await new Promise(r => setTimeout(r, 1200))
        const r = await rpc<{ status: string; result: Test | null } | null>('safety_command_result', { p_school_id: schoolId, p_command_id: id })
        if (r?.status === 'done' && r.result) { setTest(r.result); break }
        if (r?.status === 'expired') { setTest({ ok: false, code: 'gateway_offline' }); break }
      }
    } catch (e) { setError(errorText(e)) }
    if (alive.current) setBusy(false)
  }
  const save = async () => {
    setBusy(true); setError('')
    try {
      let connectionId: string | null = choice === 'shared' ? f.connection : null
      if (direct) connectionId = (await rpc<{ id: string }>('safety_save_connection', { p_school_id: schoolId, p_connection: { gateway_id: f.gateway, kind: choice, label: f.label.trim() || (choice === 'nvr' ? 'Recorder ' : 'Camera ') + f.code, sealed: await sealed() } })).id
      const { id } = await rpc<{ id: string }>('safety_save_camera', { p_school_id: schoolId, p_camera: { ...(edit ? { id: edit.id } : {}), code: f.code, name: f.name, connection_id: connectionId, channel: channelled ? Number(f.channel) || 1 : 1, is_simulated: choice === 'sim', ai_enabled: f.ai, recording: wired ? f.recording : 'none' } })
        .catch(async e => { if (direct && connectionId) await rpc('safety_delete_connection', { p_school_id: schoolId, p_connection_id: connectionId }).catch(() => undefined); throw e })
      const room = rooms.find(r => r.id === f.room), changed = f.building !== (edit?.location.building_id ?? '') || f.floor !== (edit?.location.floor_id ?? '') || f.room !== (edit?.location.room_id ?? '')
      if (place && b && changed) await rpc('safety_place_camera', { p_school_id: schoolId, p_camera_id: id, p_location: { building_id: b.id, floor_id: f.floor || b.floors[0].id, room_id: room?.id ?? null, place: room ? 'room' : 'corridor', place_label: '', x: room?.x ?? b.x, z: room?.z ?? b.z, rotation: 0, fov: 90, range_m: 8, mount_height: 2.6 } })
      onClose(place && f.exact ? { ...(edit ?? {} as Camera), id } : undefined)
    } catch (e) { setError(errorText(e)); setBusy(false) }
  }
  const next = () => { if (missing) { setError(missing); return } setError(''); setStep(steps[index + 1]) }
  const option = (v: Choice, Icon: typeof Video, title: string, text: string) => <button type="button" className="cs-choice" aria-pressed={choice === v} onClick={() => { setChoice(v); setTest(null); setError('') }}><b><Icon size={17}/> {title}</b><span>{text}</span></button>
  const input = (label: string, key: 'code' | 'name' | 'label' | 'host' | 'port' | 'path' | 'username' | 'password' | 'channel', hint?: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label className="cs-field">{label}<input value={f[key]} onChange={e => { set({ [key]: key === 'code' ? e.target.value.toUpperCase() : e.target.value }); setTest(null) }} autoComplete="off" spellCheck={false} {...more}/>{hint && <small>{hint}</small>}</label>
  return <Dialog title={edit ? `Edit ${edit.code}` : 'Add a camera'} onClose={() => onClose()} footer={<>
    <button type="button" className="cs-btn" disabled={busy || index <= 0} onClick={() => { setError(''); setStep(steps[index - 1]) }}>Back</button>
    {step === 7 ? <button type="button" className="cs-btn is-solid" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : edit ? 'Save changes' : wired ? 'Save and activate' : 'Save camera'}</button> : <button type="button" className="cs-btn is-solid" disabled={busy} onClick={next}>{step === 4 && !test?.ok ? 'Continue without a test' : 'Next'}</button>}</>}>
    <div><ol className="cs-steps" aria-hidden>{steps.map((s, i) => <li key={s} className={i <= index ? 'done' : ''}/>)}</ol><p className="cs-muted cs-small" style={{ margin: '8px 0 0' }}>Step {index + 1} of {steps.length}</p><h3 style={{ margin: 0 }}>{STEPS[step]}</h3></div>

    {step === 0 && <><div className="cs-choices">
      {list.connections.length > 0 && option('shared', Cable, 'Already connected device', 'Add another channel of a recorder, or reuse a connection.')}
      {option('nvr', Server, 'Recorder (NVR or DVR)', 'Most schools with several cameras have one. Connect it once, then add each channel.')}
      {option('onvif', Radio, 'ONVIF camera', 'A network camera that supports the ONVIF standard. The video address is found automatically.')}
      {option('rtsp', Video, 'Video address (RTSP)', 'You know the exact video path from the camera’s manual.')}
      {option('none', HelpCircle, 'No compatible camera', 'Plan the camera now and connect it later.')}
      {sim && option('sim', Video, 'Simulated camera', 'For training and tests only. It has no video.')}
    </div>
    {choice === 'none' && <Note title="Choosing a camera">Look for a network (IP) camera or recorder with ONVIF Profile S or RTSP, H.264 video and a wired connection. Older analogue cameras work through a DVR that offers RTSP. Ask your installer to confirm this in writing before buying: RADX has not certified any brand. Do not place cameras in toilets, changing rooms or other private spaces.</Note>}
    {direct && !gateways.length && <Note tone="warn" title="A safety gateway is needed first">It reads the camera inside your network. <button type="button" className="cs-link" onClick={onPair}>Add a gateway</button></Note>}</>}

    {step === 1 && <div className="cs-form">{input('Camera ID', 'code', 'Shown in every alert. For example CAM-012.', { maxLength: 24 })}{input('Camera name', 'name', 'For example Second floor corridor.', { maxLength: 60 })}</div>}

    {step === 2 && (direct ? <div className="cs-form">
      <label className="cs-field">Safety gateway<select value={f.gateway} onChange={e => set({ gateway: e.target.value })}>{gateways.map(g => <option key={g.id} value={g.id}>{g.name}{g.status !== 'online' ? ' (offline)' : ''}</option>)}</select></label>
      {choice === 'nvr' && input('Name of the recorder', 'label', 'You reuse it for its other channels.', { maxLength: 60, placeholder: 'Main recorder' })}
      {input('Address in your network', 'host', 'The IP address, for example 192.168.1.40', { inputMode: 'url' })}{input('Port', 'port', `Usually ${PORT[choice as ConnectionKind]}.`, { inputMode: 'numeric', placeholder: String(PORT[choice as ConnectionKind]) })}
      {choice !== 'onvif' && input('Video path', 'path', choice === 'nvr' ? 'From the recorder’s manual. Write {channel} where the channel number goes. Leave empty to find it through ONVIF.' : 'The part after the address, for example /stream1.', { placeholder: choice === 'nvr' ? '/Streaming/Channels/{channel}01' : '/stream1' })}
      {choice === 'nvr' && input('Channel number', 'channel', undefined, { type: 'number', min: 1, max: 256 })}
      <label className="cs-check cs-wide"><input type="checkbox" checked={f.tls} onChange={e => set({ tls: e.target.checked })}/><span>Use an encrypted connection<small>Only if the device supports it.</small></span></label>
    </div> : <div className="cs-form"><label className="cs-field">Connected device<select value={f.connection} onChange={e => set({ connection: e.target.value })}>{list.connections.map(c => <option key={c.id} value={c.id}>{c.label} ({KIND[c.kind]}, {c.cameras} in use)</option>)}</select></label>{channelled && input('Channel number', 'channel', 'The number of this camera on the device.', { type: 'number', min: 1, max: 256 })}</div>)}

    {step === 3 && <><div className="cs-form">{input('User name', 'username', undefined, { autoComplete: 'off' })}{input('Password', 'password', undefined, { type: 'password', autoComplete: 'new-password' })}</div><Note title="Kept secret">The address and sign-in are locked on this device so that only your gateway can open them. Acadamix, RADX and other staff cannot read them, and they are never shown again. Use a viewing-only account on the camera.</Note></>}

    {step === 4 && <><p>The gateway now tries to open the video and looks at one picture.</p><div><button type="button" className="cs-btn is-solid" disabled={busy} onClick={() => void runTest()}>{busy ? <><Loader2 size={15} className="sd-spin"/> Testing…</> : test ? 'Test again' : 'Test connection'}</button></div>
      <div role="status">{test && (test.ok ? <Note tone="good" title="The camera works">{[test.width && `${test.width} × ${test.height}`, test.fps && `${Math.round(test.fps)} pictures a second`, test.codec, test.maker, test.model, test.channels && test.channels > 1 && `${test.channels} channels found`].filter(Boolean).join(' · ')}</Note> : <Note tone="bad" title={PROBLEM[test.code ?? '']?.title ?? 'The camera could not be opened'}>{PROBLEM[test.code ?? '']?.help ?? 'Check the details and try again.'}</Note>)}</div></>}

    {step === 5 && (!place ? <Note>Your role cannot change camera places. The Admin can place this camera in School Design.</Note> : !design?.buildings.length ? <Note tone="warn" title="There is no School Design yet">Draw the buildings there first. Until then, alerts from this camera cannot say where it is.</Note> : <><div className="cs-form">
      <label className="cs-field">Building<select value={f.building} onChange={e => set({ building: e.target.value, floor: design.buildings.find(x => x.id === e.target.value)?.floors[0]?.id ?? '', room: '' })}><option value="">Set later</option>{design.buildings.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      {b && <label className="cs-field">Floor<select value={f.floor} onChange={e => set({ floor: e.target.value, room: '' })}>{b.floors.map(x => <option key={x.id} value={x.id}>{floorName(x.level)}</option>)}</select></label>}
      {b && <label className="cs-field">Room<select value={f.room} onChange={e => set({ room: e.target.value })}><option value="">Corridor or other place</option>{rooms.map(r => <option key={r.id} value={r.id}>{[r.name, r.number].filter(Boolean).join(' ')}</option>)}</select></label>}</div>
      <label className="cs-check"><input type="checkbox" checked={f.exact} onChange={e => set({ exact: e.target.checked })}/><span>Open the plan after saving<small>Drag the camera to its exact spot and set its direction there.</small></span></label></>)}

    {step === 6 && <div className="cs-stack">
      {wired && <label className="cs-check"><input type="checkbox" checked={f.recording === 'external'} onChange={e => set({ recording: e.target.checked ? 'external' : 'none' })}/><span>The recorder or camera records this video<small>Acadamix does not store full recordings. It only saves short clips for incidents. The recording state is shown only if the device reports it.</small></span></label>}
      <label className="cs-check"><input type="checkbox" checked={f.ai} onChange={e => set({ ai: e.target.checked })}/><span>Use AI detection on this camera<small>It starts with the school’s detection settings. Change them for this camera under Detection.</small></span></label>
      <Note>The AI does not recognise faces or identify anyone. It only tells staff to look.</Note></div>}

    {step === 7 && <><dl className="cs-dl"><dt>Camera</dt><dd>{f.code} {f.name}</dd><dt>Connection</dt><dd>{choice === 'shared' ? connection?.label : choice === 'none' ? 'Planned, not connected' : choice === 'sim' ? 'Simulated, no video' : KIND[choice as ConnectionKind]}</dd>{wired && <><dt>Test</dt><dd>{test?.ok ? 'Passed' : 'Not passed yet'}</dd></>}<dt>Place</dt><dd>{b ? [b.name, floorName(b.floors.find(x => x.id === f.floor)?.level ?? 0), rooms.find(r => r.id === f.room)?.name ?? 'corridor'].join(', ') : 'Not set'}</dd><dt>AI detection</dt><dd>{f.ai ? 'On' : 'Off'}</dd></dl>
      {wired && !test?.ok && <Note tone="warn">The connection was not tested. The camera is saved and the gateway keeps trying to connect.</Note>}{test?.ok && <p className="cs-row"><CircleCheck size={16}/> Ready to activate.</p>}</>}
    {error && <Note tone="bad">{error}</Note>}
  </Dialog>
}
