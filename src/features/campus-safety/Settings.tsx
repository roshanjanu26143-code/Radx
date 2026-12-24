import { useCallback, useEffect, useState } from 'react'
import { ConfirmDialog } from '../../components/AppUI'
import { CHANNEL, dateTime, errorText, media, PRIORITY, rpc, type Channel, type Permission, type Priority } from './api'
import Rules from './Rules'
import { can, refreshAccess, refreshAlerts, refreshCameras, useCameras, useSafety } from './store'
import { Dialog, Head, Note } from './ui'

type Group = { id?: string; name: string; roles: string[]; user_ids: string[]; priorities: Priority[]; channels: Channel[]; is_escalation: boolean; is_active: boolean }
type AccessRow = { role?: string; user_id?: string; permissions: Permission[]; camera_scope: 'all' | 'selected'; camera_ids: string[]; incident_scope: 'all' | 'assigned'; is_default?: boolean }
type Data = {
  settings: { notice_accepted_at: string | null; notice_accepted_name: string | null; evidence_enabled: boolean; evidence_seconds: number; evidence_retention_days: number; incident_retention_days: number; escalation_minutes: number; max_escalations: number; simulation_enabled: boolean }
  limits: Record<string, number | null>; groups: Group[]; access: AccessRow[]; people: { user_id: string; name: string; role: string; access: AccessRow | null }[]; channels: Record<string, boolean>; reach: { staff: number; with_login: number; with_phone: number; teachers: number; teachers_in_portal: number }
}
const PERMS: Record<Permission, string> = { view_overview: 'See the overview', view_feeds: 'Watch live cameras', register_cameras: 'Add and change cameras', edit_locations: 'Place cameras on the plan', configure_detection: 'Change detection rules', view_incidents: 'Open incidents', view_evidence: 'Open evidence', acknowledge: 'Acknowledge alerts', confirm: 'Confirm or mark as false', resolve: 'Resolve and assign', export_reports: 'Make reports', manage_retention: 'Change safety settings' }
const ALL = Object.keys(PERMS) as Permission[]
const ROLES = ['Admin', 'Principal', 'Assistant Principal', 'Correspondent', 'Academic Director', 'Teacher', 'Staff', 'Cashier-Staff', 'Accountant-Staff']
const POINTS: Record<string, [string, string]> = {
  signs: ['Signs are in place', 'Visible signs tell people that cameras are in use.'], notice: ['Parents, students and staff were informed', 'They received a clear notice about the cameras, the AI detection, who can see it and how long it is kept, with consent where the law needs it.'],
  private_spaces: ['No camera covers a private space', 'No camera is in or looks into toilets, changing rooms, medical rooms or similar places.'], human_review: ['A person decides', 'Staff check every alert. The AI never identifies, accuses or punishes anyone.'], legal_review: ['Legal advice was taken', 'The school checked its duties under the Digital Personal Data Protection Act and local CCTV rules with a qualified person.'],
}
const TABS = [['privacy', 'Privacy'], ['rules', 'Detection'], ['groups', 'Alert groups'], ['access', 'Who can do what'], ['evidence', 'Evidence and timing'], ['simulation', 'Simulation'], ['history', 'History']] as const

export default function Settings({ schoolId }: { schoolId: string }) {
  const access = useSafety(s => s.access), admin = access?.role === 'Admin', manage = can(access, 'manage_retention'), rules = can(access, 'configure_detection')
  const tabs = TABS.filter(([k]) => k === 'rules' ? rules : k === 'evidence' ? manage : admin)
  const [tab, setTab] = useState<string>(tabs[0]?.[0] ?? ''), [d, setD] = useState<Data | null>(null), [error, setError] = useState(''), [saved, setSaved] = useState('')
  const load = useCallback(async () => { if (!manage) return; try { setD(await rpc<Data>('safety_get_settings', { p_school_id: schoolId })) } catch (e) { setError(errorText(e)) } }, [schoolId, manage])
  useEffect(() => { void load() }, [load])
  const run = async (fn: string, args: Record<string, unknown>, done: string) => { setError(''); setSaved(''); try { const r = await rpc<{ outcome?: string } | null>(fn, { p_school_id: schoolId, ...args }); if (r?.outcome && r.outcome !== 'incident' && r.outcome !== 'merged') throw new Error(NOT_SENT[r.outcome] ?? 'No alert was made.'); await Promise.all([load(), refreshAccess(schoolId)]); setSaved(done); return true } catch (e) { setError(errorText(e)); return false } }
  const shared = d && { d, run, schoolId }
  return <><Head title="Safety Settings" text="Rules for this school only."/>
    <div className="cs-tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setError(''); setSaved('') }}>{l}</button>)}</div>
    <div role="status">{saved && <Note tone="good">{saved}</Note>}</div>{error && <Note tone="bad">{error}</Note>}<div style={{ height: saved || error ? 12 : 0 }}/>
    {tab === 'rules' ? <Rules schoolId={schoolId}/> : tab === 'history' ? <History schoolId={schoolId}/> : !shared ? !error && <div className="cs-empty" role="status">Loading…</div>
      : tab === 'privacy' ? <Privacy {...shared}/> : tab === 'groups' ? <Groups {...shared}/> : tab === 'access' ? <AccessTab {...shared}/> : tab === 'evidence' ? <Evidence key={JSON.stringify(shared.d.settings)} {...shared}/> : tab === 'simulation' ? <Simulation {...shared}/> : null}
  </>
}
type P = { d: Data; schoolId: string; run: (fn: string, args: Record<string, unknown>, done: string) => Promise<boolean> }

function Privacy({ d, run }: P) {
  const [on, setOn] = useState<string[]>([]), at = d.settings.notice_accepted_at
  return <div className="cs-card"><h3>Before cameras are used</h3>{at ? <Note tone="good" title="Confirmed">{d.settings.notice_accepted_name} confirmed these points on {dateTime(at)}.</Note> : <p>Live view, detection and evidence stay off until the Admin confirms each point.</p>}
    <div className="cs-stack" style={{ margin: '14px 0' }}>{Object.entries(POINTS).map(([k, [t, x]]) => <label className="cs-check" key={k}><input type="checkbox" checked={!!at || on.includes(k)} disabled={!!at} onChange={e => setOn(e.target.checked ? [...on, k] : on.filter(v => v !== k))}/><span><b>{t}</b><small>{x}</small></span></label>)}</div>
    {!at && <button type="button" className="cs-btn is-solid" disabled={on.length < Object.keys(POINTS).length} onClick={() => void run('safety_accept_notice', { p_confirmations: on }, 'Confirmed. Cameras can be used now.')}>Confirm and turn on</button>}
    <p className="cs-small cs-muted" style={{ marginTop: 14 }}>Campus Safety has no face recognition, does not identify people, and has no function to guess emotions or guilt.</p></div>
}

function Groups({ d, run }: P) {
  const [edit, setEdit] = useState<Group | null>(null), [remove, setRemove] = useState<Group | null>(null), set = (p: Partial<Group>) => setEdit(e => e && { ...e, ...p }), flip = <T,>(a: T[], v: T) => a.includes(v) ? a.filter(x => x !== v) : [...a, v]
  const off = (c: Channel) => c === 'whatsapp' && !d.channels.whatsapp ? 'WhatsApp is not connected for this school yet.' : c === 'sms' && !d.channels.sms ? 'Turn on “Campus safety alert” in SMS automation first.' : c === 'email' ? 'Needs the RADX email service.' : ''
  return <div className="cs-stack"><Note title={`A critical alert reaches ${d.reach.staff} staff now`}>{d.reach.with_login} have an Acadamix login and see the warning in the app. {d.reach.with_phone} have a phone number for SMS. {d.reach.teachers > 0 && <>Teachers see the warning in the Teacher Portal: {d.reach.teachers_in_portal} of {d.reach.teachers} are signed in there now. Ask them to turn on phone alerts there.</>}</Note>
    {d.groups.map(g => <div className="cs-rule" key={g.id}><div className="cs-spread"><div><b>{g.name}</b>{g.is_escalation && <> <span className="cs-tag">Gets escalations</span></>}{!g.is_active && <> <span className="cs-tag warn">Off</span></>}<div className="cs-small cs-muted">{g.roles.length === ROLES.length ? 'All staff' : g.roles.join(', ')}{g.user_ids.length > 0 && ` and ${g.user_ids.length} chosen ${g.user_ids.length > 1 ? 'people' : 'person'}`} · {g.priorities.map(p => PRIORITY[p]).join(', ')} · {g.channels.map(c => CHANNEL[c]).join(', ')}</div></div><div className="cs-row"><button type="button" className="cs-btn" onClick={() => setEdit(g)}>Edit</button><button type="button" className="cs-btn is-danger" onClick={() => setRemove(g)}>Delete</button></div></div></div>)}
    <div><button type="button" className="cs-btn" onClick={() => setEdit({ name: '', roles: [], user_ids: [], priorities: ['critical'], channels: ['in_app', 'push'], is_escalation: false, is_active: true })}>Add a group</button></div>
    {edit && <Dialog title={edit.id ? 'Edit group' : 'New group'} onClose={() => setEdit(null)} footer={<><button type="button" className="cs-btn" onClick={() => setEdit(null)}>Cancel</button><button type="button" className="cs-btn is-solid" disabled={edit.name.trim().length < 2 || !edit.priorities.length || !edit.roles.length && !edit.user_ids.length} onClick={async () => { if (await run('safety_save_group', { p_group: edit }, 'Group saved.')) setEdit(null) }}>Save group</button></>}>
      <label className="cs-field">Name<input value={edit.name} maxLength={60} onChange={e => set({ name: e.target.value })}/></label>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend><b>Roles</b></legend><div className="cs-form">{ROLES.map(r => <label className="cs-check" key={r}><input type="checkbox" checked={edit.roles.includes(r)} onChange={() => set({ roles: flip(edit.roles, r) })}/><span>{r}</span></label>)}</div></fieldset>
      {d.people.length > 0 && <details><summary>Add single people ({edit.user_ids.length})</summary><div className="cs-form" style={{ marginTop: 8 }}>{d.people.map(p => <label className="cs-check" key={p.user_id}><input type="checkbox" checked={edit.user_ids.includes(p.user_id)} onChange={() => set({ user_ids: flip(edit.user_ids, p.user_id) })}/><span>{p.name}<small>{p.role}</small></span></label>)}</div></details>}
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend><b>Alerts</b></legend><div className="cs-row" style={{ gap: 18 }}>{(Object.keys(PRIORITY) as Priority[]).map(p => <label className="cs-check" key={p}><input type="checkbox" checked={edit.priorities.includes(p)} onChange={() => set({ priorities: flip(edit.priorities, p) })}/><span>{PRIORITY[p]}</span></label>)}</div></fieldset>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend><b>Channels</b></legend><div className="cs-stack">{(Object.keys(CHANNEL) as Channel[]).map(c => <label className="cs-check" key={c}><input type="checkbox" checked={c === 'in_app' || edit.channels.includes(c)} disabled={c === 'in_app'} onChange={() => set({ channels: flip(edit.channels, c) })}/><span>{CHANNEL[c]}{off(c) && <small>{off(c)}</small>}</span></label>)}</div></fieldset>
      <label className="cs-check"><input type="checkbox" checked={edit.is_escalation} onChange={e => set({ is_escalation: e.target.checked })}/><span>Alert this group again when nobody acknowledges</span></label>
      <label className="cs-check"><input type="checkbox" checked={edit.is_active} onChange={e => set({ is_active: e.target.checked })}/><span>Group is on</span></label></Dialog>}
    <ConfirmDialog open={!!remove} title="Delete this group?" message={`${remove?.name} gets no more safety alerts.`} confirmLabel="Delete group" destructive onConfirm={() => { const g = remove!; setRemove(null); void run('safety_save_group', { p_group: { id: g.id, remove: true } }, 'Group deleted.') }} onCancel={() => setRemove(null)}/></div>
}

function AccessTab({ d, run, schoolId }: P) {
  const { list } = useCameras(schoolId, 60), [edit, setEdit] = useState<{ title: string; row: AccessRow; own: boolean } | null>(null), [person, setPerson] = useState('')
  const row = edit?.row, set = (p: Partial<AccessRow>) => setEdit(e => e && { ...e, row: { ...e.row, ...p } })
  const text = (r: AccessRow) => r.permissions.length ? r.permissions.map(p => PERMS[p]).join(', ') + (r.permissions.includes('view_feeds') ? r.camera_scope === 'all' ? ' · all cameras' : ` · ${r.camera_ids.length} chosen camera${r.camera_ids.length === 1 ? '' : 's'}` : '') + (r.permissions.includes('view_incidents') && r.incident_scope === 'assigned' ? ' · assigned incidents only' : '') : 'Only sees alerts sent to them'
  const own = d.people.filter(p => p.access), pick = d.people.find(p => p.user_id === person)
  return <div className="cs-stack"><Note>No role sees all footage by itself. Choose the cameras for each role. The Admin has all rights. A setting for one person replaces the setting of their role.</Note>
    {d.access.map(r => <div className="cs-rule" key={r.role}><div className="cs-spread"><div><b>{r.role}</b>{!r.is_default && <> <span className="cs-tag">Changed</span></>}<div className="cs-small cs-muted">{text(r)}</div></div><button type="button" className="cs-btn" onClick={() => setEdit({ title: r.role!, row: r, own: !r.is_default })}>Change</button></div></div>)}
    <h3 style={{ margin: 0 }}>Single people</h3>{own.map(p => <div className="cs-rule" key={p.user_id}><div className="cs-spread"><div><b>{p.name}</b> <span className="cs-muted">{p.role}</span><div className="cs-small cs-muted">{text(p.access!)}</div></div><button type="button" className="cs-btn" onClick={() => setEdit({ title: p.name, row: { ...p.access!, user_id: p.user_id }, own: true })}>Change</button></div></div>)}
    <div className="cs-filters"><select aria-label="Person" value={person} onChange={e => setPerson(e.target.value)}><option value="">Choose a person</option>{d.people.filter(p => !p.access && p.role !== 'Admin').map(p => <option key={p.user_id} value={p.user_id}>{p.name} ({p.role})</option>)}</select><button type="button" className="cs-btn" disabled={!pick} onClick={() => { const base = d.access.find(a => a.role === pick!.role); setEdit({ title: pick!.name, own: false, row: { user_id: pick!.user_id, permissions: base?.permissions ?? [], camera_scope: base?.camera_scope ?? 'selected', camera_ids: base?.camera_ids ?? [], incident_scope: base?.incident_scope ?? 'all' } }); setPerson('') }}>Give own rights</button></div>
    {edit && row && <Dialog title={'Rights of ' + edit.title} onClose={() => setEdit(null)} footer={<><div className="cs-row"><button type="button" className="cs-btn" onClick={() => setEdit(null)}>Cancel</button>{edit.own && <button type="button" className="cs-btn" onClick={async () => { if (await run('safety_save_access', { p_access: { role: row.role, user_id: row.user_id, reset: true } }, 'Standard rights are back.')) setEdit(null) }}>Back to standard</button>}</div><button type="button" className="cs-btn is-solid" onClick={async () => { if (await run('safety_save_access', { p_access: { role: row.role, user_id: row.user_id, permissions: row.permissions, camera_scope: row.camera_scope, camera_ids: row.camera_ids, incident_scope: row.incident_scope } }, 'Rights saved.')) setEdit(null) }}>Save</button></>}>
      <div className="cs-form">{ALL.map(p => <label className="cs-check" key={p}><input type="checkbox" checked={row.permissions.includes(p)} onChange={e => set({ permissions: e.target.checked ? [...row.permissions, p] : row.permissions.filter(x => x !== p) })}/><span>{PERMS[p]}</span></label>)}</div>
      {(row.permissions.includes('view_feeds') || row.permissions.includes('view_evidence')) && <><label className="cs-field">Cameras<select value={row.camera_scope} onChange={e => set({ camera_scope: e.target.value as AccessRow['camera_scope'] })}><option value="selected">Only the chosen cameras</option><option value="all">All cameras</option></select></label>{row.camera_scope === 'selected' && <div className="cs-form">{list?.cameras.filter(c => !c.is_simulated).map(c => <label className="cs-check" key={c.id}><input type="checkbox" checked={row.camera_ids.includes(c.id)} onChange={e => set({ camera_ids: e.target.checked ? [...row.camera_ids, c.id] : row.camera_ids.filter(x => x !== c.id) })}/><span>{c.code} {c.name}</span></label>)}</div>}</>}
      {row.permissions.includes('view_incidents') && <label className="cs-field">Incidents<select value={row.incident_scope} onChange={e => set({ incident_scope: e.target.value as AccessRow['incident_scope'] })}><option value="all">All incidents</option><option value="assigned">Only incidents assigned to them</option></select></label>}</Dialog>}
  </div>
}

function Evidence({ d, run }: P) {
  const [s, setS] = useState(d.settings), max = d.limits.safety_retention_days, set = (p: Partial<typeof s>) => setS({ ...s, ...p })
  const num = (label: string, key: 'evidence_seconds' | 'evidence_retention_days' | 'incident_retention_days' | 'escalation_minutes' | 'max_escalations', min: number, m: number, hint: string) => <label className="cs-field">{label}<input type="number" required min={min} max={m} value={s[key]} onChange={e => set({ [key]: Number(e.target.value) })}/><small>{hint}</small></label>
  return <form className="cs-card" onSubmit={e => { e.preventDefault(); void run('safety_save_settings', { p_settings: { evidence_enabled: s.evidence_enabled, evidence_seconds: s.evidence_seconds, evidence_retention_days: s.evidence_retention_days, incident_retention_days: s.incident_retention_days, escalation_minutes: s.escalation_minutes, max_escalations: s.max_escalations } }, 'Settings saved.') }}>
    <h3>Evidence</h3><label className="cs-check" style={{ marginBottom: 14 }}><input type="checkbox" checked={s.evidence_enabled} onChange={e => set({ evidence_enabled: e.target.checked })}/><span>Save a picture and a short clip for each incident<small>Stored encrypted, opened only by people with the evidence right.</small></span></label>
    <div className="cs-form">{num('Clip length (seconds)', 'evidence_seconds', 4, 30, '4 to 30.')}{num('Delete evidence after (days)', 'evidence_retention_days', 1, max && max > 0 ? max : 3650, max && max > 0 ? `Your plan allows up to ${max} days. Keep it as short as you can.` : 'Keep it as short as you can.')}{num('Delete incidents after (days)', 'incident_retention_days', 30, 3650, 'At least 30.')}</div>
    <h3 style={{ marginTop: 20 }}>Escalation</h3><div className="cs-form">{num('Alert leaders again after (minutes)', 'escalation_minutes', 1, 240, 'When nobody acknowledged a critical or high alert.')}{num('How many times', 'max_escalations', 1, 10, '1 to 10.')}</div><button className="cs-btn is-solid" style={{ marginTop: 16 }}>Save settings</button></form>
}

const NOT_SENT: Record<string, string> = { not_in_plan: 'This detection is not in your plan.', module_not_activated: 'Confirm the privacy points first.', camera_off: 'This camera is switched off.', outside_hours: 'This detection is not active at this time of day. Change its hours or choose another one.', cooldown: 'The same practice alert was closed a moment ago. Wait a few minutes or choose another one.' }
function Simulation({ d, run, schoolId }: P) {
  const { list } = useCameras(schoolId, 60), sims = list?.cameras.filter(c => c.is_simulated) ?? [], [cam, setCam] = useState(''), [cat, setCat] = useState('physical_altercation'), [cats, setCats] = useState<{ key: string; name: string; in_plan: boolean }[]>([]), camera = cam || sims[0]?.id || ''
  useEffect(() => { void rpc<{ categories: typeof cats }>('safety_rules', { p_school_id: schoolId, p_camera_id: null }).then(r => setCats(r.categories)).catch(() => undefined) }, [schoolId])
  const add = async () => { if (await run('safety_save_camera', { p_camera: { code: 'SIM-' + (sims.length + 1), name: 'Practice camera', is_simulated: true, ai_enabled: true } }, 'Practice camera added. Place it on the plan in Camera Locations, so the alert has a place.')) await refreshCameras(schoolId) }
  return <div className="cs-card"><h3>Practice alerts</h3><p>Use this to train staff and to test the warning and the notifications. Practice alerts go through the real alert path, are marked “Simulation” everywhere, and are left out of all numbers. They are never shown as camera detections.</p>
    <Note tone="warn">The chosen groups really receive them. Tell your staff first.</Note>
    <label className="cs-check" style={{ margin: '14px 0' }}><input type="checkbox" checked={d.settings.simulation_enabled} onChange={e => void run('safety_save_settings', { p_settings: { simulation_enabled: e.target.checked } }, e.target.checked ? 'Simulation mode is on.' : 'Simulation mode is off.')}/><span>Simulation mode</span></label>
    {d.settings.simulation_enabled && <div className="cs-stack"><div className="cs-form"><label className="cs-field">Practice camera<select value={camera} onChange={e => setCam(e.target.value)}>{!sims.length && <option value="">None yet</option>}{sims.map(c => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></label><label className="cs-field">What to practise<select value={cat} onChange={e => setCat(e.target.value)}>{cats.filter(c => c.in_plan).map(c => <option key={c.key} value={c.key}>{c.name}</option>)}</select></label></div>
      <div className="cs-row"><button type="button" className="cs-btn is-solid" disabled={!camera} onClick={async () => { if (await run('safety_simulate', { p_camera_id: camera, p_category: cat }, 'Practice alert sent.')) await refreshAlerts(schoolId) }}>Send practice alert</button><button type="button" className="cs-btn" onClick={() => void add()}>Add practice camera</button></div></div>}</div>
}

type Log = { id: number; at: string; actor: string; role: string | null; action: string; note: string | null; incident_no: string | null; camera: string | null }
function History({ schoolId }: { schoolId: string }) {
  const [rows, setRows] = useState<Log[] | null>(null), [error, setError] = useState(''), [more, setMore] = useState(true)
  const load = useCallback(async (before: number | null) => { try { const r = await rpc<Log[]>('safety_history', { p_school_id: schoolId, p_before: before }); setMore(r.length === 100); setRows(o => before && o ? [...o, ...r] : r) } catch (e) { setError(errorText(e)) } }, [schoolId])
  useEffect(() => { void load(null) }, [load])
  if (!rows) return <div className="cs-empty">{error || 'Loading…'}</div>
  return <><p className="cs-muted">Who watched a camera, opened evidence or changed something. It cannot be edited.</p><div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>Time</th><th>Who</th><th>What</th><th>About</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{dateTime(r.at)}</td><td>{r.actor}<div className="cs-small cs-muted">{r.role}</div></td><td>{r.action.replace(/[._]/g, ' ').replace(/^./, c => c.toUpperCase())}{r.note && <div className="cs-small cs-muted">{r.note}</div>}</td><td>{[r.incident_no, r.camera].filter(Boolean).join(' · ') || '–'}</td></tr>)}</tbody></table></div>{!rows.length && <div className="cs-empty">Nothing yet.</div>}{more && rows.length > 0 && <button type="button" className="cs-btn" style={{ marginTop: 10 }} onClick={() => void load(rows[rows.length - 1].id)}>Show older</button>}</>
}

/** Browser notifications on this device, for the signed-in person. */
export function PushSwitch({ schoolId }: { schoolId: string }) {
  const works = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  const [on, setOn] = useState<boolean | null>(null), [text, setText] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { if (works) void navigator.serviceWorker.getRegistration('/sw.js').then(r => r?.pushManager.getSubscription()).then(s => setOn(!!s && localStorage.getItem('acadamix-safety-push') === schoolId)).catch(() => setOn(false)) }, [works, schoolId])
  if (!works || on === null) return null
  const change = async () => {
    setBusy(true); setText('')
    try {
      if (on) { const s = await (await navigator.serviceWorker.getRegistration('/sw.js'))?.pushManager.getSubscription(); if (s) await rpc('safety_push_save', { p_school_id: schoolId, p_subscription: s.toJSON(), p_on: false }); localStorage.removeItem('acadamix-safety-push'); setOn(false) }
      else {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Allow notifications for this site in your browser first.')
        const { public_key } = await media<{ public_key: string }>({ action: 'push_key' }), raw = atob(public_key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((public_key.length + 3) % 4))
        await navigator.serviceWorker.register('/sw.js'); const reg = await navigator.serviceWorker.ready
        const s = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) })
        await rpc('safety_push_save', { p_school_id: schoolId, p_subscription: s.toJSON(), p_on: true }); localStorage.setItem('acadamix-safety-push', schoolId); setOn(true)
      }
    } catch (e) { setText(errorText(e)) }
    setBusy(false)
  }
  return <div className="cs-row cs-noprint cs-small" style={{ marginBottom: 14 }}><button type="button" className="cs-btn" disabled={busy} onClick={() => void change()}>{on ? 'Turn off alerts on this device' : 'Get alerts on this device'}</button><span className="cs-muted">{text || (on ? 'You get safety alerts here even when Acadamix is closed.' : 'Shows safety alerts even when Acadamix is closed.')}</span></div>
}
