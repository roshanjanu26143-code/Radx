import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Crosshair, KeyRound, LogOut, MapPin, Plus, RotateCcw, ShieldCheck, UserCog } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { ChangePasswordScreen } from '../auth/AuthScreens'
import { fmtAgo, fmtDate, fmtNum, title } from '../lib/format'
import { ActionDialog, Badge, Card, DataTable, DateRange, Empty, ErrorState, KV, Kpi, Modal, Note, PageHeader, Tabs, PageLoading } from '../components/ui'
import { BarList } from '../components/Chart'

/* ------------------------------- Maps ------------------------------- */

export function MapsPage() {
  const { can } = useAuth()
  const { data, error, loading, reload } = useApi<any>('maps.list')
  const [f, setF] = useState({ state: '', city: '', plan: '', status: '' })
  const [edit, setEdit] = useState<any>(null)
  const schools: any[] = data?.schools ?? []
  const filtered = schools.filter((s) => (!f.state || s.state === f.state) && (!f.city || s.city === f.city) && (!f.plan || s.plan_code === f.plan) && (!f.status || s.account_status === f.status))
  const located = filtered.filter((s) => s.latitude !== null && s.longitude !== null)
  const uniq = (k: string, rows = schools) => Array.from(new Set(rows.map((s) => s[k]).filter(Boolean))).sort() as string[]
  const count = (k: string) => Object.entries(filtered.reduce((m: Record<string, number>, s) => { const v = s[k] || 'Not set'; m[v] = (m[v] ?? 0) + 1; return m }, {})).map(([label, value]) => ({ label, value: value as number })).sort((a, b) => b.value - a.value)
  return (
    <>
      <PageHeader title="Map" description="School locations. Positions come only from a location an administrator set or approximated from the school's registered city, state and PIN code." />
      <ErrorState error={error} retry={reload} />
      {loading && !data ? <PageLoading /> : data && <>
        <div className="filters">
          <select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value, city: '' })} aria-label="State"><option value="">All states</option>{uniq('state').map((s) => <option key={s}>{s}</option>)}</select>
          <select value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} aria-label="City"><option value="">All cities</option>{uniq('city', f.state ? schools.filter((s) => s.state === f.state) : schools).map((s) => <option key={s}>{s}</option>)}</select>
          <select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })} aria-label="Plan"><option value="">All plans</option>{uniq('plan_code').map((s) => <option key={s}>{s}</option>)}</select>
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Account status"><option value="">All statuses</option>{uniq('account_status').map((s) => <option key={s} value={s}>{title(s)}</option>)}</select>
        </div>
        <div className="kpis"><Kpi label="Schools shown" value={fmtNum(filtered.length)} /><Kpi label="On the map" value={fmtNum(located.length)} hint={filtered.length - located.length ? `${filtered.length - located.length} without a location` : undefined} /><Kpi label="States" value={fmtNum(new Set(filtered.map((s) => s.state).filter(Boolean)).size)} /><Kpi label="Cities" value={fmtNum(new Set(filtered.map((s) => s.city).filter(Boolean)).size)} /></div>
        <div className="grid-2-1">
          <Card className="map-card"><SchoolMap schools={located} />{!located.length && <div className="map-empty">No school has a location yet. {can('maps.manage') ? 'Use "Locate" in the table below.' : ''}</div>}</Card>
          <div className="stack"><Card title="Schools by state"><BarList items={count('state')} /></Card><Card title="Schools by city"><BarList items={count('city').slice(0, 10)} /></Card></div>
        </div>
        <Card title="Schools">
          <DataTable rows={filtered} exportName="school-locations" searchKeys={['school_name', 'school_id', 'city', 'state', 'pincode']} columns={[
            { key: 'school_name', label: 'School', render: (s) => <Link to={`/p/acadamix/schools/${s.school_id}`}>{s.school_name}</Link> }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'pincode', label: 'PIN' },
            { key: 'plan_code', label: 'Plan' }, { key: 'account_status', label: 'Account', render: (s) => <Badge value={s.account_status} /> },
            { key: 'loc', label: 'Location', render: (s) => s.latitude !== null ? <span className="small">{Number(s.latitude).toFixed(4)}, {Number(s.longitude).toFixed(4)} <small className="muted">{s.location_source}</small></span> : <span className="muted small">Not set</span> },
            { key: 'x', label: '', render: (s) => can('maps.manage') && <button className="btn btn-sm" onClick={() => setEdit(s)}><MapPin size={13} />Locate</button> }]} />
        </Card>
      </>}
      {edit && <LocationDialog school={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} />}
    </>
  )
}

function LocationDialog({ school, onClose, onDone }: { school: any; onClose: () => void; onDone: () => void }) {
  const [lat, setLat] = useState(school.latitude ?? ''); const [lng, setLng] = useState(school.longitude ?? '')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); onDone() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) } }
  const valid = lat !== '' && lng !== '' && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180
  return (
    <Modal title={`Location: ${school.school_name}`} onClose={onClose}>
      <div className="stack">
        <KV items={[['Registered address', [school.city, school.state, school.pincode].filter(Boolean).join(', ') || 'Not provided']]} />
        <button className="btn" disabled={busy || !(school.city || school.pincode)} onClick={() => run(() => api('maps.geocode', { school_id: school.school_id }))}><Crosshair size={14} />Approximate from city and PIN (OpenStreetMap)</button>
        <p className="muted small">Or enter exact coordinates the school has shared with you:</p>
        <div className="row-gap"><label className="field"><span>Latitude</span><input value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" /></label><label className="field"><span>Longitude</span><input value={lng} onChange={(e) => setLng(e.target.value)} inputMode="decimal" /></label></div>
        {err && <div className="alert alert-error">{err}</div>}
        <div className="row-end">
          {school.latitude !== null && <button className="btn btn-danger-outline" disabled={busy} onClick={() => run(() => api('maps.set', { p_school_id: school.school_id, p_lat: null, p_lng: null, p_source: 'manual', p_label: null }))}>Remove location</button>}
          <button className="btn btn-primary" disabled={busy || !valid} onClick={() => run(() => api('maps.set', { p_school_id: school.school_id, p_lat: Number(lat), p_lng: Number(lng), p_source: 'manual', p_label: 'Set by administrator' }))}>Save coordinates</button>
        </div>
      </div>
    </Modal>
  )
}

function SchoolMap({ schools }: { schools: any[] }) {
  const el = useRef<HTMLDivElement>(null); const map = useRef<L.Map | null>(null); const layer = useRef<L.LayerGroup | null>(null)
  useEffect(() => {
    if (!el.current || map.current) return
    map.current = L.map(el.current, { center: [22.5, 79], zoom: 4, scrollWheelZoom: false })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map.current)
    layer.current = L.layerGroup().addTo(map.current)
    return () => { map.current?.remove(); map.current = null }
  }, [])
  useEffect(() => {
    const g = layer.current; if (!g || !map.current) return
    g.clearLayers()
    const color = getComputedStyle(document.documentElement).getPropertyValue('--series-1').trim() || '#257de0'
    const pts: L.LatLngTuple[] = []
    for (const s of schools) {
      const p: L.LatLngTuple = [Number(s.latitude), Number(s.longitude)]; pts.push(p)
      const m = L.circleMarker(p, { radius: 8, color: '#fff', weight: 2, fillColor: s.account_status === 'suspended' ? '#b42318' : color, fillOpacity: 0.95 })
      const div = document.createElement('div'); const b = document.createElement('strong'); b.textContent = s.school_name; div.appendChild(b)
      const sub = document.createElement('div'); sub.textContent = `${s.school_id} · ${s.plan_code ?? '—'} · ${s.account_status}`; div.appendChild(sub)
      const loc = document.createElement('small'); loc.textContent = s.location_label ?? s.location_source; div.appendChild(loc)
      m.bindPopup(div).addTo(g)
    }
    if (pts.length === 1) map.current.setView(pts[0], 11); else if (pts.length > 1) map.current.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 12 })
  }, [schools])
  return <div ref={el} className="map" role="region" aria-label="Map of schools" />
}

/* ---------------------------- System logs --------------------------- */

const SOURCES = ['all', 'audit', 'auth', 'api', 'event', 'security', 'ai', 'payment', 'email', 'connector', 'deployment']

export function LogsPage() {
  const { can } = useAuth()
  const [sp, setSp] = useSearchParams()
  const today = new Date(); const weekAgo = new Date(Date.now() - 7 * 864e5)
  const [range, setRange] = useState({ from: weekAgo.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10) })
  const [search, setSearch] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(0)
  const source = sp.get('source') ?? 'all'
  const { data, error, loading, reload } = useApi<any>('logs', { p_source: source, p_search: q || null, p_from: `${range.from}T00:00:00+05:30`, p_to: `${range.to}T23:59:59+05:30`, p_page: page })
  const [audit, setAudit] = useState<any>(null); const [open, setOpen] = useState<any>(null)
  return (
    <>
      <PageHeader title="System logs" description="Audit trail, sign-ins, API calls, platform events, security, AI, payments, email, connectors and deployments. Personal data is masked."
        actions={can('audit.read') && <button className="btn btn-sm" onClick={async () => setAudit(await api('audit.verify'))}><ShieldCheck size={14} />Verify audit integrity</button>} />
      {audit && <Note tone={audit.ok ? 'info' : 'warn'}>{audit.ok ? `Audit trail intact: ${fmtNum(audit.rows)} entries verified against the hash chain.` : `Audit chain broken at entries ${audit.broken.join(', ')}.`}</Note>}
      <div className="filters">
        <select value={source} onChange={(e) => { setPage(0); setSp(e.target.value === 'all' ? {} : { source: e.target.value }) }} aria-label="Source">{SOURCES.filter((s) => s !== 'audit' || can('audit.read')).map((s) => <option key={s} value={s}>{s === 'all' ? 'All sources' : title(s)}</option>)}</select>
        <DateRange from={range.from} to={range.to} onChange={(from, to) => { setPage(0); setRange({ from, to }) }} />
        <form className="search" onSubmit={(e) => { e.preventDefault(); setPage(0); setQ(search) }}><input placeholder="Search messages, press Enter" value={search} onChange={(e) => setSearch(e.target.value)} /></form>
      </div>
      <ErrorState error={error} retry={reload} />
      <Card>
        {loading && !data ? <PageLoading /> : data && (data.rows.length ? <div className="table-scroll"><table className="table logs"><thead><tr><th>Time (IST)</th><th>Source</th><th>Level</th><th>Message</th></tr></thead>
          <tbody>{data.rows.map((r: any, i: number) => <tr key={i} tabIndex={0} onClick={() => setOpen(r)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(r) }} className="clickable"><td className="nowrap">{fmtDate(r.at, true)}</td><td><span className="tag">{r.source}</span></td><td><Badge value={r.level} /></td><td className="mono small">{r.message}</td></tr>)}</tbody></table></div>
          : <Empty title="No log entries">Nothing was recorded for this source and range.</Empty>)}
        {data && <div className="pager"><button className="btn btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span className="muted small">Page {page + 1}</span><button className="btn btn-sm" disabled={data.rows.length < 100} onClick={() => setPage(page + 1)}>Next</button></div>}
      </Card>
      {open && <Modal title={`${title(open.source)} · ${fmtDate(open.at, true)}`} onClose={() => setOpen(null)}><p className="mono small">{open.message}</p><pre className="code">{JSON.stringify(open.meta, null, 2)}</pre></Modal>}
    </>
  )
}

/* ------------------------- Platform settings ------------------------ */

export function SettingsPage() {
  const { can, me, refresh } = useAuth()
  const [sp, setSp] = useSearchParams()
  const { data: d, error, loading, reload } = useApi<any>('settings.get')
  const tab = sp.get('tab') ?? 'general'
  const setTab = (t: string) => setSp({ tab: t })
  return (
    <>
      <PageHeader title="Platform settings" description="Global configuration of RADX Control Center. Changes are audited; security-critical settings are reserved for the Super Owner." />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <PageLoading /> : d && <>
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'general', label: 'General' }, { id: 'security', label: 'Security & sessions' }, { id: 'notifications', label: 'Notifications' },
          { id: 'admins', label: 'Administrators', hidden: !d.admins.length }, { id: 'roles', label: 'Roles & permissions' }, { id: 'account', label: 'My account' }]} />
        {tab === 'general' && <GeneralSettings d={d} reload={() => { reload(); refresh() }} />}
        {tab === 'security' && <SecuritySettings d={d} reload={reload} />}
        {tab === 'notifications' && <NotificationSettings d={d} reload={reload} />}
        {tab === 'admins' && <AdminsTab d={d} reload={reload} />}
        {tab === 'roles' && <RolesTab d={d} reload={reload} />}
        {tab === 'account' && <AccountTab />}
      </>}
      {!can('settings.manage') && d && tab !== 'account' && <Note>Your role can view these settings but not change them.</Note>}
      <span hidden>{me?.email}</span>
    </>
  )
}

function SaveBar({ changes, onSaved, label = 'Save changes' }: { changes: Record<string, unknown> | null; onSaved: () => void; label?: string }) {
  const [confirm, setConfirm] = useState(false)
  if (!changes || !Object.keys(changes).length) return null
  return <>
    <div className="row-end"><button className="btn btn-primary" onClick={() => setConfirm(true)}>{label}</button></div>
    {confirm && <ActionDialog title="Save platform settings" confirmLabel="Save" onClose={() => setConfirm(false)}
      description={<>Changing: {Object.keys(changes).map((k) => title(k)).join(', ')}</>}
      onConfirm={async (reason) => { await api('settings.update', { p_params: changes, p_reason: reason }); onSaved() }} />}
  </>
}

function useDraft(src: Record<string, any>, keys: string[]) {
  const init = useMemo(() => Object.fromEntries(keys.map((k) => [k, src[k]])), [src]) // eslint-disable-line react-hooks/exhaustive-deps
  const [v, setV] = useState<Record<string, any>>(init)
  useEffect(() => setV(init), [init])
  const changes = Object.fromEntries(Object.entries(v).filter(([k, val]) => JSON.stringify(val) !== JSON.stringify(init[k])))
  return [v, (k: string, val: unknown) => setV((p) => ({ ...p, [k]: val })), changes] as const
}

function GeneralSettings({ d, reload }: { d: any; reload: () => void }) {
  const s = d.settings, dis = !d.can_manage
  const [v, set, changes] = useDraft(s, ['platform_name', 'organisation_name', 'support_email', 'brand_color', 'logo_url', 'maintenance_mode', 'maintenance_message'])
  return (
    <div className="grid-2">
      <Card title="Profile & branding">
        <div className="stack">
          <label className="field"><span>Platform name</span><input disabled={dis} value={v.platform_name ?? ''} onChange={(e) => set('platform_name', e.target.value)} /></label>
          <label className="field"><span>Organisation</span><input disabled={dis} value={v.organisation_name ?? ''} onChange={(e) => set('organisation_name', e.target.value)} /></label>
          <label className="field"><span>Support email (shown to schools)</span><input disabled={dis} type="email" value={v.support_email ?? ''} onChange={(e) => set('support_email', e.target.value)} /></label>
          <label className="field"><span>Brand colour</span><input disabled={dis} type="color" value={v.brand_color ?? '#2563eb'} onChange={(e) => set('brand_color', e.target.value)} /></label>
          <label className="field"><span>Logo URL (https)</span><input disabled={dis} value={v.logo_url ?? ''} onChange={(e) => set('logo_url', e.target.value)} placeholder="https://…" /></label>
        </div>
      </Card>
      <Card title="Maintenance mode" subtitle="Shows a banner to every school in Acadamix. It does not lock schools out.">
        <div className="stack">
          <label className="check"><input type="checkbox" disabled={!d.is_super_owner} checked={!!v.maintenance_mode} onChange={(e) => set('maintenance_mode', e.target.checked)} /> Maintenance banner on</label>
          <label className="field"><span>Message</span><textarea disabled={!d.is_super_owner} rows={3} value={v.maintenance_message ?? ''} onChange={(e) => set('maintenance_message', e.target.value)} /></label>
          {!d.is_super_owner && <p className="muted small">Only the Super Owner can change maintenance mode.</p>}
        </div>
      </Card>
      <div className="span-2"><SaveBar changes={changes} onSaved={reload} /></div>
    </div>
  )
}

function SecuritySettings({ d, reload }: { d: any; reload: () => void }) {
  const s = d.settings, dis = !d.is_super_owner
  const [v, set, changes] = useDraft(s, ['session_idle_minutes', 'session_max_hours', 'login_max_attempts', 'lockout_minutes', 'ip_allowlist_enabled', 'ip_allowlist'])
  const num = (k: string, label: string, min: number, max: number) => <label className="field"><span>{label}</span><input type="number" min={min} max={max} disabled={dis} value={v[k] ?? ''} onChange={(e) => set(k, Number(e.target.value))} /></label>
  return (
    <div className="grid-2">
      <Card title="Sessions & sign-in">
        <div className="stack">{num('session_idle_minutes', 'Sign out after inactivity (minutes)', 5, 240)}{num('session_max_hours', 'Maximum session length (hours)', 1, 72)}{num('login_max_attempts', 'Failed attempts before lockout', 3, 20)}{num('lockout_minutes', 'Lockout duration (minutes)', 1, 1440)}
          <Note>MFA (authenticator app) is mandatory for every administrator and cannot be turned off.</Note></div>
      </Card>
      <Card title="IP allowlist" subtitle="When on, administrators can sign in and call the API only from these addresses (single IPs or CIDR ranges).">
        <div className="stack">
          <label className="check"><input type="checkbox" disabled={dis} checked={!!v.ip_allowlist_enabled} onChange={(e) => set('ip_allowlist_enabled', e.target.checked)} /> Enforce IP allowlist</label>
          <label className="field"><span>Allowed addresses, one per line</span><textarea rows={5} disabled={dis} value={(v.ip_allowlist ?? []).join('\n')} onChange={(e) => set('ip_allowlist', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} placeholder="203.0.113.10&#10;198.51.100.0/24" /></label>
          <Note tone="warn">Include your own current address before turning this on, or you will lock yourself out.</Note>
        </div>
      </Card>
      {dis && <div className="span-2"><Note>Only the Super Owner can change security settings.</Note></div>}
      <div className="span-2"><SaveBar changes={changes} onSaved={reload} /></div>
    </div>
  )
}

function NotificationSettings({ d, reload }: { d: any; reload: () => void }) {
  const s = d.settings, dis = !d.can_manage
  const [v, set, changes] = useDraft(s, ['notify_email_enabled', 'notify_email_to', 'notify_min_priority', 'thresholds'])
  const th = v.thresholds ?? {}
  const [testing, setTesting] = useState<string | null>(null)
  return (
    <div className="grid-2">
      <Card title="Email alerts to RADX" subtitle="In-app notifications always appear. Email copies are sent when email delivery is configured.">
        <div className="stack">
          <label className="check"><input type="checkbox" disabled={dis} checked={!!v.notify_email_enabled} onChange={(e) => set('notify_email_enabled', e.target.checked)} /> Email important notifications</label>
          <label className="field"><span>Recipients, one per line</span><textarea rows={3} disabled={dis} value={(v.notify_email_to ?? []).join('\n')} onChange={(e) => set('notify_email_to', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} /></label>
          <label className="field"><span>Minimum priority to email</span><select disabled={dis} value={v.notify_min_priority ?? 'high'} onChange={(e) => set('notify_min_priority', e.target.value)}>{['low', 'normal', 'high', 'critical'].map((p) => <option key={p} value={p}>{title(p)}</option>)}</select></label>
          {d.can_manage && <div><button className="btn btn-sm" onClick={async () => { try { await api('emails.send_test'); setTesting('A test email was queued to your address. Check Emails for its delivery status.') } catch (e) { setTesting(e instanceof Error ? e.message : 'Failed') } }}>Send test email to me</button>{testing && <p className="muted small">{testing}</p>}</div>}
        </div>
      </Card>
      <Card title="Alert thresholds">
        <div className="stack">{Object.keys(th).length ? Object.entries(th).map(([k, val]) => <label key={k} className="field"><span>{title(k)}</span><input type="number" disabled={dis} value={val as number} onChange={(e) => set('thresholds', { ...th, [k]: Number(e.target.value) })} /></label>) : <p className="muted">No thresholds configured.</p>}</div>
      </Card>
      <div className="span-2"><SaveBar changes={changes} onSaved={reload} /></div>
    </div>
  )
}

function AdminsTab({ d, reload }: { d: any; reload: () => void }) {
  const { gate } = useAuth()
  const manage = d.can_manage_admins
  const [create, setCreate] = useState(false); const [act, setAct] = useState<{ kind: string; a: any } | null>(null)
  const [secret, setSecret] = useState<{ email: string; password: string; note: string } | null>(null)
  const [form, setForm] = useState({ email: '', full_name: '', role: 'read_only_analyst' }); const [role, setRole] = useState('')
  return (
    <>
      <Card title="Administrators" actions={manage && <button className="btn btn-sm btn-primary" onClick={() => setCreate(true)}><Plus size={14} />Add administrator</button>}
        subtitle="Platform administrator accounts are separate from school accounts. There is no public sign-up.">
        <DataTable rows={d.admins} columns={[
          { key: 'full_name', label: 'Name', render: (a) => <span>{a.full_name || '—'}{a.user_id === gate?.user_id && <small className="muted"> (you)</small>}</span> }, { key: 'email', label: 'Email' },
          { key: 'role', label: 'Role', render: (a) => title(d.roles.find((r: any) => r.code === a.role)?.name ?? a.role) }, { key: 'status', label: 'Status', render: (a) => <Badge value={a.status} /> },
          { key: 'mfa', label: 'MFA', render: (a) => <Badge value={a.mfa ? 'ok' : 'pending'} label={a.mfa ? 'enrolled' : 'not yet'} /> },
          { key: 'last_login_at', label: 'Last sign-in', render: (a) => fmtAgo(a.last_login_at), sort: (a) => a.last_login_at ?? '' },
          { key: 'x', label: '', render: (a) => manage && a.user_id !== gate?.user_id && <div className="row-gap">
            <button className="btn btn-sm" title="Change role or status" onClick={() => { setRole(a.role); setAct({ kind: 'update', a }) }}><UserCog size={13} /></button>
            <button className="btn btn-sm" title="Reset password" onClick={() => setAct({ kind: 'reset_password', a })}><KeyRound size={13} /></button>
            <button className="btn btn-sm" title="Reset MFA" onClick={() => setAct({ kind: 'reset_mfa', a })}><RotateCcw size={13} /></button>
            <button className="btn btn-sm" title="End all sessions" onClick={() => setAct({ kind: 'revoke_sessions', a })}><LogOut size={13} /></button></div> }]} />
        {!manage && <Note>Only the Super Owner can add or change administrators.</Note>}
      </Card>
      {create && <ActionDialog title="Add platform administrator" confirmLabel="Create account" onClose={() => setCreate(false)}
        description="Use a dedicated email that is not used by any school account. A temporary password is shown once; the person must change it and enroll MFA at first sign-in."
        onConfirm={async (reason) => { const r = await api<any>('admins.create', { ...form, reason }); setSecret({ email: r.email, password: r.temporary_password, note: r.note }); setForm({ email: '', full_name: '', role: 'read_only_analyst' }); reload() }}>
        <label className="field"><span>Full name</span><input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></label>
        <label className="field"><span>Email</span><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label className="field"><span>Role</span><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{d.roles.map((r: any) => <option key={r.code} value={r.code}>{r.name}</option>)}</select></label>
      </ActionDialog>}
      {act && act.kind === 'update' && <ActionDialog title={`Change ${act.a.email}`} confirmLabel="Save" onClose={() => setAct(null)}
        onConfirm={async (reason) => { const st = (document.getElementById('adm-status') as HTMLSelectElement).value; const changes: Record<string, unknown> = {}; if (role !== act.a.role) changes.role = role; if (st !== act.a.status) changes.status = st; await api('admins.update', { user_id: act.a.user_id, changes, reason }); reload() }}>
        <label className="field"><span>Role</span><select value={role} onChange={(e) => setRole(e.target.value)}>{d.roles.map((r: any) => <option key={r.code} value={r.code}>{r.name}</option>)}</select></label>
        <label className="field"><span>Status</span><select id="adm-status" defaultValue={act.a.status}><option value="active">Active</option><option value="suspended">Suspended (ends sessions)</option></select></label>
      </ActionDialog>}
      {act && act.kind !== 'update' && <ActionDialog title={`${act.kind === 'reset_password' ? 'Reset password' : act.kind === 'reset_mfa' ? 'Reset MFA' : 'End all sessions'}: ${act.a.email}`} danger confirmLabel="Confirm" onClose={() => setAct(null)}
        description={act.kind === 'reset_password' ? 'A new temporary password is generated and shown once. Their sessions end and they must set a new password.' : act.kind === 'reset_mfa' ? 'Removes their authenticator. They must enroll a new one at next sign-in. Only do this after verifying their identity.' : 'Signs them out on every device.'}
        onConfirm={async (reason) => { const r = await api<any>(`admins.${act.kind}`, { user_id: act.a.user_id, reason }); if (r?.temporary_password) setSecret({ email: act.a.email, password: r.temporary_password, note: r.note }); reload() }} />}
      {secret && <Modal title="Temporary password" onClose={() => setSecret(null)}>
        <div className="stack"><KV items={[['Account', secret.email], ['Temporary password', <code className="secret">{secret.password}</code>]]} />
          <Note tone="warn">{secret.note} Share it over a secure channel. It is not stored and cannot be shown again.</Note>
          <div className="row-end"><button className="btn" onClick={() => navigator.clipboard?.writeText(secret.password)}>Copy</button><button className="btn btn-primary" onClick={() => setSecret(null)}>Done</button></div></div>
      </Modal>}
    </>
  )
}

function RolesTab({ d, reload }: { d: any; reload: () => void }) {
  const [editing, setEditing] = useState<string | null>(null); const [sel, setSel] = useState<Set<string>>(new Set())
  const modules = Array.from(new Set(d.permissions.map((p: any) => p.module))) as string[]
  const role = d.roles.find((r: any) => r.code === editing)
  return (
    <Card title="Roles & permissions" subtitle="Permissions are enforced on the server for every action. The Super Owner always has every permission; administrator management is reserved for the Super Owner.">
      <div className="table-wrap"><table className="table matrix">
        <thead><tr><th>Permission</th>{d.roles.map((r: any) => <th key={r.code} className="center">{r.name}<br /><small className="muted">{r.members} member{r.members === 1 ? '' : 's'}</small>
          {d.is_super_owner && r.code !== 'super_owner' && <><br /><button className="btn btn-xs" onClick={() => { setEditing(r.code); setSel(new Set(r.permissions)) }}>Edit</button></>}</th>)}</tr></thead>
        <tbody>{modules.map((m) => [<tr key={m} className="group"><td colSpan={d.roles.length + 1}>{title(m)}</td></tr>,
          ...d.permissions.filter((p: any) => p.module === m).map((p: any) => <tr key={p.code}><td title={p.code}>{p.description ?? p.code}</td>{d.roles.map((r: any) => <td key={r.code} className="center">{r.permissions.includes(p.code) ? <span className="yes" aria-label="allowed">●</span> : <span className="no" aria-label="not allowed">·</span>}</td>)}</tr>)])}</tbody>
      </table></div>
      {editing && role && <ActionDialog title={`Permissions: ${role.name}`} confirmLabel="Save permissions" onClose={() => setEditing(null)}
        onConfirm={async (reason) => { await api('roles.set', { p_role: editing, p_permissions: Array.from(sel), p_reason: reason }); reload() }}>
        <div className="perm-grid">{d.permissions.filter((p: any) => p.code !== 'admins.manage').map((p: any) => <label key={p.code} className="check"><input type="checkbox" checked={sel.has(p.code)} onChange={(e) => { const n = new Set(sel); e.target.checked ? n.add(p.code) : n.delete(p.code); setSel(n) }} /> <span>{p.description ?? p.code} <small className="muted">{p.code}</small></span></label>)}</div>
      </ActionDialog>}
    </Card>
  )
}

function AccountTab() {
  const { gate, me, signOut } = useAuth()
  const [done, setDone] = useState(false)
  return (
    <div className="grid-2">
      <Card title="My account"><KV items={[['Name', me?.full_name || '—'], ['Email', me?.email], ['Role', me?.role_name], ['MFA', gate?.mfa_enrolled ? 'Authenticator app enrolled' : 'Not enrolled'], ['Session assurance', gate?.aal?.toUpperCase()]]} />
        <div className="row-gap mt"><button className="btn" onClick={() => signOut('You signed out on all devices.', true)}><LogOut size={14} />Sign out everywhere</button></div>
        <Note>To replace your authenticator, ask the Super Owner to reset your MFA.</Note></Card>
      <Card title="Change password">{done ? <Note>Password changed. Other sessions were ended.</Note> : <ChangePasswordScreen embedded onDone={() => setDone(true)} />}</Card>
    </div>
  )
}
