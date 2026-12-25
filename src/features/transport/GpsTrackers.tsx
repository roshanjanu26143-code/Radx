import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Copy, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import { ago, at, errorOf, loadFleet, stateOf, STATES, type Fleet } from './shared'
import './transport.css'

type Device = { id: string; bus_id: string; provider_name: string; model_name: string | null; protocol_type: string; device_imei: string; sim_number: string | null; device_label: string | null; provider_device_id: string | null; status: string }
const PROTOCOLS: [string, string, string, string, string][] = [
  ['http_json', 'Sends to a web address (HTTP JSON)', 'The tracker sends its position to RADX itself.', 'device_webhook', 'json'],
  ['vendor_cloud', 'Through the maker\'s online portal', 'Set the maker\'s portal to forward positions to RADX with this bus\'s token.', 'vendor_cloud', 'vendor_json'],
  ['gt06_tcp', 'GT06 or Concox', 'This tracker needs a GPS gateway that translates its signal and forwards it to RADX.', 'tcp_gateway', 'custom_json'],
  ['tk103_tcp', 'TK103', 'This tracker needs a GPS gateway that translates its signal and forwards it to RADX.', 'tcp_gateway', 'custom_json'],
  ['custom_gateway', 'Another gateway', 'Your gateway forwards positions to RADX in the format shown after saving.', 'custom_gateway', 'custom_json'],
]
const BRANDS = ['Teltonika', 'Concox', 'Queclink', 'Jimi IoT']
const FIELDS: [string, string][] = [['latitude', 'gps.latitude'], ['longitude', 'gps.longitude'], ['speed', 'vehicleSpeed'], ['heading', 'course'], ['timestamp', 'gpsTime'], ['imei', 'terminal.imei']]
const hex = (b: Uint8Array) => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('')
/** The token is shown once. Only its hash is stored. */
async function newToken() { const token = hex(crypto.getRandomValues(new Uint8Array(32))); return { token, hash: hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))) } }
const ENDPOINT = String(import.meta.env.VITE_SUPABASE_URL || '') + '/functions/v1/gps-ingest'

export default function GpsTrackers({ schoolId, notify }: { schoolId: string; notify: (message: string) => void }) {
  const [fleet, setFleet] = useState<Fleet | null>(null), [devices, setDevices] = useState<Device[]>([]), [error, setError] = useState(''), [adding, setAdding] = useState(''), [open, setOpen] = useState(''), [token, setToken] = useState<{ bus: string; imei: string; value: string } | null>(null), [ask, setAsk] = useState<'' | 'token' | 'remove'>(''), [protocol, setProtocol] = useState('http_json'), [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const [f, d] = await Promise.all([loadFleet(schoolId), supabase.from('school_bus_gps_devices').select('id,bus_id,provider_name,model_name,protocol_type,device_imei,sim_number,device_label,provider_device_id,status').eq('school_id', schoolId)])
      if (d.error) throw new Error(d.error.message)
      setFleet(f); setDevices(d.data as Device[]); setError('')
    } catch (e) { setError((e as Error).message) }
  }, [schoolId])
  useEffect(() => { void load(); const poll = window.setInterval(() => { if (!document.hidden) void load() }, 20_000); return () => window.clearInterval(poll) }, [load])
  const update = async (d: Device, values: Record<string, unknown>, done: string) => { setBusy(true); const { error: e } = await supabase.from('school_bus_gps_devices').update({ ...values, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', d.id); setBusy(false); if (e) { setError(e.message); return false } notify(done); await load(); return true }
  const register = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v).trim()])), kind = PROTOCOLS.find(p => p[0] === f.protocol)!, imei = f.imei.replace(/\D/g, '')
    if (imei.length < 10) { setError('Enter the IMEI printed on the tracker, 15 digits.'); return }
    setBusy(true); const t = await newToken()
    const row = { school_id: schoolId, bus_id: adding, provider_name: f.brand, model_name: f.model || null, protocol_type: kind[0], integration_mode: kind[3], payload_format: kind[4], provider_device_id: f.provider_device_id || null, device_imei: imei, sim_number: f.sim || null, device_label: f.label || null, status: 'pending', ingest_token_hash: t.hash, device_config: { field_mapping: { ...Object.fromEntries(FIELDS.map(([k]) => [k, f['map_' + k] || null])), speed_unit: f.speed_unit } } }
    // a bus has one entry; one that was used by a phone before is taken over, so its movement history stays
    const old = devices.find(d => d.bus_id === adding && d.protocol_type === 'radx_phone' && d.status === 'inactive')
    const { error: failed } = old ? await supabase.from('school_bus_gps_devices').update({ ...row, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', old.id) : await supabase.from('school_bus_gps_devices').insert(row)
    setBusy(false)
    if (failed) { setError(/duplicate|unique/.test(failed.message) ? 'This tracker or bus is already registered.' : failed.message); return }
    setError(''); setToken({ bus: fleet!.buses.find(b => b.id === adding)!.number, imei, value: t.token }); setAdding(''); await load()
  }
  const copy = (v: string) => navigator.clipboard.writeText(v).then(() => notify('Copied.'), () => notify('Copying is not allowed in this browser. Select the text instead.'))
  const now = Date.now(), bus = fleet?.buses.find(b => b.id === open), device = devices.find(d => d.bus_id === open)

  const tokenBox = token && <div className="pg-box"><b>Token for the tracker in {token.bus}</b><p className="pg-hint">Copy it into the tracker, portal or gateway now. It cannot be shown again.</p>
    <div className="tm-code"><code>{token.value}</code><button type="button" className="secondary-action" onClick={() => void copy(token.value)}><Copy size={14}/> Copy</button></div>
    <p className="pg-hint">Send positions to</p><div className="tm-code"><code>{ENDPOINT}</code><button type="button" className="secondary-action" onClick={() => void copy(ENDPOINT)}><Copy size={14}/> Copy</button></div>
    <p className="pg-hint">With the header <code>Authorization: Bearer TOKEN</code> and this content</p><div className="tm-code"><code>{JSON.stringify({ imei: token.imei, latitude: 12.3456, longitude: 78.9012, speed_kph: 32, heading: 180, recorded_at: '2026-11-24T08:30:00Z' })}</code></div>
    <div className="pg-actions"><button type="button" className="primary-action" onClick={() => setToken(null)}>I have copied it</button></div></div>

  if (bus && device?.protocol_type === 'radx_phone') return <DetailView title={'Phone in ' + bus.number} back="GPS trackers" onBack={() => setOpen('')}><Facts items={[['Status', <Badge key="s" tone={STATES[stateOf(bus, now)].tone}>{STATES[stateOf(bus, now)].label}</Badge>], ['Last GPS update', bus.position ? at(bus.position.at) + ' (' + ago(bus.position.at, now) + ')' : 'Never'], ['Phone', device.model_name]]}/><p className="pg-note">This bus uses a phone with the RADX Bus Device app. Activate, replace or revoke it under Transport, Bus devices.</p>{device.status === 'inactive' && <div className="pg-actions"><button type="button" className="secondary-action" onClick={() => { setAdding(bus.id); setOpen(''); setToken(null) }}>Use a fitted tracker instead</button></div>}</DetailView>
  if (bus && device) {
    const s = stateOf(bus, now), kind = PROTOCOLS.find(p => p[0] === device.protocol_type)
    return <DetailView title={'Tracker in ' + bus.number} back="GPS trackers" onBack={() => { setOpen(''); setAsk(''); setToken(null) }}>
      {error && <p className="pg-note is-error" role="alert">{error}</p>}{errorOf(bus) && <p className="pg-note is-error" role="alert">The last message was refused: {errorOf(bus)}</p>}{tokenBox}
      <Facts items={[['Status', <Badge key="s" tone={STATES[s].tone}>{STATES[s].label}</Badge>], ['Last GPS update', bus.position ? at(bus.position.at) + ' (' + ago(bus.position.at, now) + ')' : 'Never'], ['Make and model', [device.provider_name, device.model_name].filter(Boolean).join(' ')], ['Connection', kind?.[1] || device.protocol_type], ['IMEI', device.device_imei], ['SIM number', device.sim_number], ['Label', device.device_label], ['ID at the provider', device.provider_device_id]]}/>
      <div className="pg-actions">{!ask && <><button type="button" className="secondary-action" disabled={busy} onClick={() => void update(device, { status: device.status === 'inactive' ? 'pending' : 'inactive' }, device.status === 'inactive' ? 'Tracker switched on.' : 'Tracker switched off.')}>{device.status === 'inactive' ? 'Switch on' : 'Switch off'}</button><button type="button" className="secondary-action" onClick={() => setAsk('token')}>New token</button><button type="button" className="pg-view is-danger" onClick={() => setAsk('remove')}>Remove tracker</button></>}</div>
      {ask && <div className="pg-note is-warn">{ask === 'token' ? 'The old token stops working at once. The tracker sends nothing until it has the new one.' : 'This also deletes every position this tracker has sent, including its movement history. Switch it off instead to keep the history.'}<div className="pg-actions">
        {ask === 'token' ? <button type="button" className="primary-action" disabled={busy} onClick={async () => { const t = await newToken(); if (await update(device, { ingest_token_hash: t.hash }, 'New token made.')) { setToken({ bus: bus.number, imei: device.device_imei, value: t.token }); setAsk('') } }}>Make a new token</button>
          : <button type="button" className="pg-view is-danger" disabled={busy} onClick={async () => { setBusy(true); const { error: e } = await supabase.from('school_bus_gps_devices').delete().eq('school_id', schoolId).eq('id', device.id); setBusy(false); if (e) { setError(e.message); return } setAsk(''); setOpen(''); notify('Tracker removed.'); await load() }}>Remove tracker and history</button>}
        <button type="button" className="secondary-action" onClick={() => setAsk('')}>Cancel</button></div></div>}
    </DetailView>
  }
  return <section className="workspace-panel"><PageHead title="GPS trackers" text="Connect the tracker in each bus. Its positions appear under Transport, Live tracking."/>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}{tokenBox}
    {adding && <form className="pg-box" onSubmit={register}><b>Tracker for {fleet?.buses.find(b => b.id === adding)?.number}</b><div className="pg-form" style={{ marginTop: 10 }}>
      <label>Make<input name="brand" list="gps-brands" maxLength={80} required/><datalist id="gps-brands">{BRANDS.map(b => <option key={b} value={b}/>)}</datalist></label><label>Model<input name="model" maxLength={80}/></label><label>IMEI<input name="imei" inputMode="numeric" minLength={10} maxLength={20} placeholder="15 digits on the tracker" required/></label>
      <label>How it connects<select name="protocol" value={protocol} onChange={e => setProtocol(e.target.value)}>{PROTOCOLS.map(p => <option key={p[0]} value={p[0]}>{p[1]}</option>)}</select></label><label>SIM number<input name="sim" maxLength={20} inputMode="tel"/></label><label>Label<input name="label" maxLength={80} placeholder="Dashboard tracker"/></label></div>
      <p className="pg-hint">{PROTOCOLS.find(p => p[0] === protocol)![2]}</p>
      <details className="tm-more"><summary>The tracker uses its own field names</summary><p className="pg-hint">Common names are recognised without this. Fill in only the names that differ.</p><div className="pg-form">{FIELDS.map(([k, eg]) => <label key={k}>{k === 'imei' ? 'IMEI' : k === 'timestamp' ? 'Time' : k[0].toUpperCase() + k.slice(1)}<input name={'map_' + k} maxLength={80} placeholder={eg}/></label>)}<label>Speed is sent in<select name="speed_unit"><option value="kph">km/h</option><option value="mph">mph</option><option value="knots">Knots</option><option value="m/s">m/s</option></select></label><label>ID at the provider<input name="provider_device_id" maxLength={120}/></label></div></details>
      <div className="pg-actions"><button className="primary-action" disabled={busy}>Save tracker</button><button type="button" className="secondary-action" onClick={() => { setAdding(''); setError('') }}>Cancel</button></div></form>}
    {!fleet ? !error && <div className="pg-empty">Loading…</div> : !fleet.buses.length ? <div className="pg-empty"><b>No buses</b>Add the buses under Transport first.</div> : <div className="pg-table"><table><thead><tr><th>Bus</th><th>Tracker</th><th>Status</th><th>Last GPS update</th><th/></tr></thead><tbody>{fleet.buses.map(b => { const d = devices.find(x => x.bus_id === b.id), s = stateOf(b, now); return <tr key={b.id}><td><b>{b.number}</b><small>{fleet.routes.find(r => r.id === b.route_id)?.name}</small></td><td>{d ? [d.provider_name, d.model_name].filter(Boolean).join(' ') : '—'}{d && <small>{d.protocol_type === 'radx_phone' ? 'Phone, see Bus devices' : d.device_imei}</small>}</td><td><Badge tone={STATES[s].tone}>{STATES[s].label}</Badge>{errorOf(b) && <small className="tm-error">{errorOf(b)}</small>}</td><td>{ago(b.position?.at, now)}</td><td className="num">{d ? <button type="button" className="pg-view" onClick={() => { setOpen(b.id); setToken(null) }}>View</button> : <button type="button" className="pg-view" onClick={() => { setAdding(b.id); setToken(null) }}><Plus size={13}/> Add tracker</button>}</td></tr> })}</tbody></table></div>}
  </section>
}
