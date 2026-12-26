import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCheck, Paperclip, Play, RefreshCw, ScanLine, ShieldCheck } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { fmtAgo, fmtBytes, fmtDate, fmtNum, title } from '../lib/format'
import { ActionDialog, Badge, Card, DataTable, Empty, ErrorState, KV, Kpi, Note, PageHeader, Tabs, PageLoading } from '../components/ui'

const CATEGORIES = ['school_registration', 'profile_change', 'subscription_upgrade', 'storage_extension', 'account_recovery', 'technical_support', 'platform_access', 'feature_request', 'how_to', 'billing', 'data_correction', 'website_contact', 'other']
const STATUSES = ['new', 'under_review', 'in_progress', 'waiting_user', 'resolved', 'closed', 'approved', 'rejected']
const STATUS_LABEL: Record<string, string> = { new: 'Open', under_review: 'Under Review', in_progress: 'In Progress', waiting_user: 'Waiting for User' }
const statusLabel = (s: string) => STATUS_LABEL[s] ?? title(s)
type StoredFile = { path: string; name: string }

/** Files are private. Each opening asks the server for a short-lived link and is written to the audit log. */
function Files({ id, files }: { id: string; files?: StoredFile[] | null }) {
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('')
  if (!files?.length) return null
  const open = async (f: StoredFile) => {
    const tab = window.open('about:blank', '_blank'); if (tab) tab.opener = null
    setBusy(f.path); setErr('')
    try { const r = await api('requests.file', { p_id: id, p_path: f.path }); if (tab) tab.location.href = r.url; else window.location.assign(r.url) } catch (e) { tab?.close(); setErr(e instanceof Error ? e.message : 'The file could not be opened') } finally { setBusy('') }
  }
  return <div className="row-gap wrap">{files.map((f) => <button key={f.path} type="button" className="btn btn-sm" disabled={busy === f.path} onClick={() => open(f)}><Paperclip size={13} />{f.name || 'File'}</button>)}{err && <span className="muted small" role="alert">{err}</span>}</div>
}
const ADDRESS = [['address_line_1', 'Address line 1'], ['address_line_2', 'Address line 2'], ['city_town', 'City or town'], ['state', 'State'], ['pincode', 'Pincode']] as const
function AddressSource({ id, source }: { id: string; source: any }) {
  const photo = source.location_photo, gps = photo?.gps
  return <>
    <h4>Address change</h4>
    <table className="table"><thead><tr><th /><th>Registered now</th><th>Requested</th></tr></thead><tbody>{ADDRESS.map(([k, l]) => { const a = source.current?.[k] || '—', b = source.requested?.[k] || '—'; return <tr key={k}><td>{l}</td><td>{a}</td><td>{a !== b ? <strong>{b}</strong> : b}</td></tr> })}</tbody></table>
    <KV items={[['Reason', source.reason], ['Reviewer note', source.reviewer_note || '—']]} />
    <h4>Proof documents</h4><Files id={id} files={source.files} />
    <h4>Photo of the new location</h4>{photo ? <><Files id={id} files={[photo]} /><p className="muted small">{photo.source === 'camera' ? 'Taken with the camera in Acadamix' : 'Uploaded from the device'}{photo.captured_at ? `, ${fmtDate(photo.captured_at, true)}` : ''}. {gps
      ? <>Reported position: <a href={`https://www.openstreetmap.org/?mlat=${gps.lat}&mlon=${gps.lng}#map=17/${gps.lat}/${gps.lng}`} target="_blank" rel="noreferrer">{Number(gps.lat).toFixed(5)}, {Number(gps.lng).toFixed(5)}</a> {gps.source === 'photo_metadata' ? 'from the photo file' : 'from the device'}{gps.accuracy_m ? `, within about ${Math.round(gps.accuracy_m)} m` : ''}. This is not verified. Compare it with the documents.</> : 'The photo has no position.'}</p></> : <p className="muted">No photo.</p>}
  </>
}

export function RequestsPage() {
  const [f, setF] = useState({ status: '', category: '', search: '' }); const [q, setQ] = useState('')
  const { data, error, loading, reload } = useApi<any>('requests.list', { p_status: f.status || null, p_category: f.category || null, p_search: q || null })
  const navigate = useNavigate()
  useEffect(() => { const h = () => reload(); window.addEventListener('radx:notification', h); return () => window.removeEventListener('radx:notification', h) }, [reload])
  return (
    <>
      <PageHeader title="Requests" description="Support tickets and requests from schools: plan, storage, registration number and address changes." />
      <ErrorState error={error} retry={reload} />
      {data && <div className="kpis">{STATUSES.map((s) => <button key={s} className={`kpi kpi-btn ${f.status === s ? 'kpi-active' : ''}`} onClick={() => setF({ ...f, status: f.status === s ? '' : s })}><span className="kpi-label">{statusLabel(s)}</span><strong className="kpi-value">{fmtNum(data.counts[s] ?? 0)}</strong></button>)}</div>}
      <Card>
        <div className="table-toolbar">
          <form className="search" onSubmit={(e) => { e.preventDefault(); setQ(f.search) }}><input placeholder="Request no., school or title, press Enter" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} /></form>
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category"><option value="">All categories</option>{CATEGORIES.map((c) => <option key={c} value={c}>{title(c)}</option>)}</select>
        </div>
        {loading && !data ? <PageLoading /> : data && <DataTable rows={data.rows} exportName="requests" onRow={(r) => navigate(`/p/acadamix/requests/${r.id}`)} empty="No requests match." columns={[
          { key: 'request_no', label: 'Request ID' }, { key: 'school_name', label: 'School', render: (r) => r.school_name ? <span>{r.school_name}<small className="muted"> {r.school_id}</small></span> : '—' },
          { key: 'category', label: 'Category', render: (r) => title(r.category) }, { key: 'title', label: 'Title' }, { key: 'priority', label: 'Priority', render: (r) => <Badge value={r.priority} /> },
          { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} label={statusLabel(r.status)} /> }, { key: 'assigned_name', label: 'Assigned' }, { key: 'created_at', label: 'Submitted', render: (r) => fmtDate(r.created_at, true), sort: (r) => r.created_at }]} />}
      </Card>
    </>
  )
}

export function RequestDetailPage() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('requests.detail', { p_id: id })
  const [msg, setMsg] = useState(''); const [kind, setKind] = useState<'reply' | 'note'>('reply')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const [decision, setDecision] = useState<string | null>(null)
  const run = async (action: string, params: Record<string, unknown>) => { setBusy(true); setErr(null); try { await api('requests.action', { p_id: id, p_action: action, p_params: params }); reload() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); throw e } finally { setBusy(false) } }
  if (loading && !d) return <PageLoading />
  if (error) return <><Link to="/p/acadamix/requests" className="back"><ArrowLeft size={14} />Requests</Link><ErrorState error={error} retry={reload} /></>
  if (!d) return null
  const r = d.request, manage = can('requests.manage'), closed = ['approved', 'rejected', 'resolved', 'closed'].includes(r.status), linked = !!r.source_table, decides = ['school_address_change_requests', 'school_registration_change_requests'].includes(r.source_table)
  return (
    <>
      <Link to="/p/acadamix/requests" className="back"><ArrowLeft size={14} />Requests</Link>
      <PageHeader title={r.title} description={`${r.request_no} · ${title(r.category)} · submitted ${fmtDate(r.created_at, true)}`} actions={<div className="row-gap"><Badge value={r.priority} /><Badge value={r.status} label={statusLabel(r.status)} /></div>} />
      {err && <div className="alert alert-error">{err}</div>}
      <div className="grid-2-1">
        <div className="stack">
          <Card title="Description">{r.description ? <p className="prewrap">{r.description}</p> : <p className="muted">No description.</p>}
            <Files id={id} files={r.attachments} />
            {d.source?.kind === 'address' && <AddressSource id={id} source={d.source} />}
            {d.source && d.source.kind !== 'address' && <><h4>Linked Acadamix request</h4><KV items={Object.entries(d.source).filter(([k]) => k !== 'files').map(([k, v]) => [title(k), k === 'extra_bytes' ? fmtBytes(v) : String(v ?? '—')])} />
              <Files id={id} files={d.source.files} /></>}
            {d.source && <Note>Approving applies the change to the school right away. Rejecting needs a reason, which the school sees.</Note>}</Card>
          <Card title="History">{d.notes.length ? <div className="timeline">{d.notes.map((n: any) => <div key={n.id} className={`tl tl-${n.kind}`}><small className="muted">{title(n.kind === 'school_message' ? 'school' : n.kind)} · {n.author} · {fmtDate(n.created_at, true)}</small><p className="prewrap">{n.body}</p><Files id={id} files={n.attachments} /></div>)}</div> : <Empty title="No notes yet" />}</Card>
          {manage && <Card title="Respond">
            <div className="tabs small"><button className={kind === 'reply' ? 'tab active' : 'tab'} onClick={() => setKind('reply')}>Reply to school</button><button className={kind === 'note' ? 'tab active' : 'tab'} onClick={() => setKind('note')}>Internal note</button></div>
            <textarea rows={4} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={kind === 'reply' ? 'Visible to the school admin in Acadamix, and emailed when email is configured.' : 'Only RADX administrators see internal notes.'} />
            <div className="row-end"><button className="btn btn-primary" disabled={busy || !msg.trim()} onClick={() => run(kind, { body: msg }).then(() => setMsg('')).catch(() => {})}>{kind === 'reply' ? 'Send reply' : 'Add note'}</button>{kind === 'reply' && !linked && !closed && <button className="btn" disabled={busy || !msg.trim()} onClick={() => run('reply', { body: msg }).then(() => { setMsg(''); return run('status', { status: 'waiting_user' }) }).catch(() => {})}>Send and wait for the school</button>}</div>
          </Card>}
        </div>
        <div className="stack">
          <Card title="School">{d.school ? <KV items={[['School', <Link to={`/p/acadamix/schools/${d.school.school_id}`}>{d.school.school_name}</Link>], ['School ID', d.school.school_id], ['Plan', `${d.school.plan_code ?? '—'} · ${title(d.school.plan_status)}`], ['Account', <Badge value={d.school.account_status} />], ['Submitted by', r.submitted_by_email]]} /> : <p className="muted">Not linked to a school.</p>}</Card>
          {manage && <Card title="Workflow">
            <div className="stack">
              <label className="field"><span>Assigned administrator</span><select value={r.assigned_to ?? ''} disabled={busy} onChange={(e) => run('assign', { admin_id: e.target.value || null }).catch(() => {})}><option value="">Unassigned</option>{d.admins.map((a: any) => <option key={a.user_id} value={a.user_id}>{a.name}</option>)}</select></label>
              <label className="field"><span>Priority</span><select value={r.priority} disabled={busy} onChange={(e) => run('set_priority', { priority: e.target.value }).catch(() => {})}>{['low', 'normal', 'high', 'urgent'].map((p) => <option key={p} value={p}>{title(p)}</option>)}</select></label>
              {!closed && <div className="row-gap wrap">
                {r.status === 'new' && <button className="btn btn-sm" disabled={busy} onClick={() => run('status', { status: 'under_review' }).catch(() => {})}>Start review</button>}
                {r.status !== 'in_progress' && !linked && <button className="btn btn-sm" disabled={busy} onClick={() => run('status', { status: 'in_progress' }).catch(() => {})}>In progress</button>}
                {r.status !== 'waiting_user' && !linked && <button className="btn btn-sm" disabled={busy} onClick={() => run('status', { status: 'waiting_user' }).catch(() => {})}>Waiting for user</button>}
                {linked && <><button className="btn btn-sm btn-primary" onClick={() => setDecision('approved')}>Approve</button><button className="btn btn-sm btn-danger-outline" onClick={() => setDecision('rejected')}>Reject</button></>}
                {!decides && <button className={`btn btn-sm ${linked ? '' : 'btn-primary'}`} onClick={() => setDecision('resolved')}>Resolve</button>}
                {!linked && <button className="btn btn-sm" onClick={() => setDecision('closed')}>Close</button>}
              </div>}
              {closed && <p className="muted small">{statusLabel(r.status)} {fmtDate(r.resolved_at, true)}{r.resolution ? `: ${r.resolution}` : ''}</p>}
              {closed && !linked && <button className="btn btn-sm" disabled={busy} onClick={() => run('status', { status: 'in_progress' }).catch(() => {})}>Open again</button>}
            </div>
          </Card>}
        </div>
      </div>
      {decision && <ActionDialog title={`${{ approved: 'Approve', rejected: 'Reject', resolved: 'Resolve', closed: 'Close' }[decision]} request ${r.request_no}`} confirmLabel={title(decision)} danger={decision === 'rejected'} onClose={() => setDecision(null)}
        description={linked && decision !== 'resolved' ? 'This applies the decision to the school record right away.' : 'The resolution note is visible to the school.'}
        onConfirm={async (reason) => run('status', { status: decision, body: reason })} />}
    </>
  )
}

export function NotificationsPage() {
  const [f, setF] = useState({ category: '', unread: false, page: 0 })
  const { data, error, loading, reload } = useApi<any>('notifications.list', { p_category: f.category || null, p_unread_only: f.unread, p_page: f.page })
  const navigate = useNavigate()
  useEffect(() => { const h = () => reload(); window.addEventListener('radx:notification', h); return () => window.removeEventListener('radx:notification', h) }, [reload])
  const mark = async (ids: number[] | null) => { await api('notifications.mark', { p_ids: ids ?? [], p_all: ids === null }); window.dispatchEvent(new Event('radx:notifications-read')); reload() }
  return (
    <>
      <PageHeader title="Notifications" description="Created from persistent platform events (deduplicated, retried). New ones arrive live."
        actions={<button className="btn btn-sm" onClick={() => mark(null)}><CheckCheck size={14} />Mark all read</button>} />
      <ErrorState error={error} retry={reload} />
      <Card>
        <div className="table-toolbar">
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, page: 0 })} aria-label="Category"><option value="">All categories</option>{(data?.categories ?? []).map((c: string) => <option key={c} value={c}>{title(c)}</option>)}</select>
          <label className="check"><input type="checkbox" checked={f.unread} onChange={(e) => setF({ ...f, unread: e.target.checked, page: 0 })} /> Unread only</label>
          <span className="muted small">{data ? `${data.unread} unread` : ''}</span>
        </div>
        {loading && !data ? <PageLoading /> : data && (data.rows.length ? <ul className="notif-list">{data.rows.map((n: any) => (
          <li key={n.id} className={n.read ? '' : 'unread'} onClick={() => { if (!n.read) mark([n.id]); if (n.link) navigate(n.link) }}>
            <Badge value={n.priority} /><div><strong>{n.title}</strong>{n.body && <p className="muted small">{n.body}</p>}</div><span className="muted small">{title(n.category)} · {fmtAgo(n.created_at)}</span>
          </li>))}</ul> : <Empty title="No notifications">New school registrations, requests, payment failures, expiries, usage and storage warnings, service problems and security alerts appear here.</Empty>)}
        {data && <div className="pager"><button className="btn btn-sm" disabled={f.page === 0} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</button><button className="btn btn-sm" disabled={data.rows.length < 50} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</button></div>}
      </Card>
    </>
  )
}

export function SecurityPage() {
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('security.overview')
  const [tab, setTab] = useState('events')
  const [ev, setEv] = useState<any>(null); const [evStatus, setEvStatus] = useState('investigating')
  const [scanning, setScanning] = useState(false); const [audit, setAudit] = useState<any>(null)
  const scan = d?.scans?.[0]
  return (
    <>
      <PageHeader title="Security Center" description="Security events recorded by the platform, configuration scans run against the live database, and the audit trail."
        actions={<>{can('audit.read') && <button className="btn btn-sm" onClick={async () => setAudit(await api('audit.verify'))}><ShieldCheck size={14} />Verify audit chain</button>}
          {can('security.manage') && <button className="btn btn-sm btn-primary" disabled={scanning} onClick={async () => { setScanning(true); try { await api('security.scan'); reload() } finally { setScanning(false) } }}><ScanLine size={14} />{scanning ? 'Scanning…' : 'Run configuration scan'}</button>}</>} />
      {audit && <Note tone={audit.ok ? 'info' : 'warn'}>{audit.ok ? `Audit trail verified: ${fmtNum(audit.rows)} entries, hash chain intact (${fmtDate(audit.checked_at, true)}).` : `Audit chain broken at entries ${audit.broken.join(', ')}. Investigate database access.`}</Note>}
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <PageLoading /> : d && <>
        <div className="kpis">
          <Kpi label="Open events" value={fmtNum(d.counts.open)} tone={d.counts.open ? 'warn' : 'good'} /><Kpi label="Investigating" value={fmtNum(d.counts.investigating)} />
          <Kpi label="Critical open" value={fmtNum(d.counts.critical_open)} tone={d.counts.critical_open ? 'bad' : 'good'} /><Kpi label="High open" value={fmtNum(d.counts.high_open)} tone={d.counts.high_open ? 'warn' : undefined} />
          <Kpi label="Failed sign-ins (24h)" value={fmtNum(d.failed_logins.last_24h)} hint={`${d.failed_logins.last_7d} in 7 days`} />
          <Kpi label="School tables with RLS" value={`${d.tenant_isolation.school_tables - d.tenant_isolation.school_tables_without_rls.length}/${d.tenant_isolation.school_tables}`} tone={d.tenant_isolation.school_tables_without_rls.length ? 'bad' : 'good'} />
          <Kpi label="Last scan" value={scan ? fmtAgo(scan.finished_at) : 'Never'} hint={scan ? `${scan.summary.critical} critical · ${scan.summary.high} high · ${scan.summary.medium} medium` : 'No scan has been run'} />
        </div>
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'events', label: 'Security events' }, { id: 'scan', label: 'Scan findings' }, { id: 'logins', label: 'Sign-ins & sessions' }, { id: 'admin', label: 'Administrative activity' }]} />
        {tab === 'events' && <Card><DataTable rows={d.events} exportName="security-events" searchKeys={['title', 'kind', 'ip']} columns={[
          { key: 'created_at', label: 'When', render: (r) => fmtDate(r.created_at, true), sort: (r) => r.created_at }, { key: 'severity', label: 'Severity', render: (r) => <Badge value={r.severity} /> },
          { key: 'title', label: 'Event' }, { key: 'kind', label: 'Type', render: (r) => title(r.kind) }, { key: 'ip', label: 'IP' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'resolution_note', label: 'Resolution' },
          { key: 'x', label: '', render: (r) => can('security.manage') && !['resolved', 'dismissed'].includes(r.status) && <button className="btn btn-sm" onClick={() => { setEv(r); setEvStatus(r.status === 'open' ? 'investigating' : 'resolved') }}>Update</button> }]} empty="No security events recorded." /></Card>}
        {tab === 'scan' && <Card title={scan ? `Scan of ${fmtDate(scan.finished_at, true)}` : 'No scan yet'} subtitle={scan ? `Checks: ${scan.summary.checks?.map((c: string) => title(c)).join(', ')}` : 'Run a configuration scan to check RLS, definer views and functions, public buckets, exposed secret columns, administrator MFA and audit integrity.'}>
          {scan && (scan.findings.length ? <ul className="findings">{scan.findings.map((f: any, i: number) => <li key={i}><Badge value={f.severity} /><div><strong>{f.title}</strong><p className="muted small">{f.remediation}</p></div></li>)}</ul> : <Note>No findings.</Note>)}
          <Note>This scan checks database and platform configuration only. It is not a penetration test or a code vulnerability scan; dependency advisories are on the Dependencies page.</Note></Card>}
        {tab === 'logins' && <div className="grid-2">
          <Card title="Recent failed sign-ins"><DataTable rows={d.failed_logins.recent} columns={[{ key: 'at', label: 'When', render: (r) => fmtDate(r.at, true) }, { key: 'email', label: 'Email' }, { key: 'ip', label: 'IP' }, { key: 'stage', label: 'Step' }, { key: 'reason', label: 'Reason', render: (r) => title(r.reason) }]} empty="No failed sign-ins." /></Card>
          <Card title="Administrator sessions"><DataTable rows={d.sessions} columns={[{ key: 'admin', label: 'Admin' }, { key: 'role', label: 'Role', render: (r) => title(r.role) }, { key: 'mfa', label: 'MFA', render: (r) => <Badge value={r.mfa ? 'ok' : 'failed'} label={r.mfa ? 'enrolled' : 'missing'} /> }, { key: 'sessions', label: 'Sessions', align: 'right' }, { key: 'last_login_at', label: 'Last sign-in', render: (r) => fmtAgo(r.last_login_at) }, { key: 'last_login_ip', label: 'From IP' }]} />
            <Note>End another administrator's sessions from Platform Settings › Administrators.</Note></Card>
        </div>}
        {tab === 'admin' && <Card title="Latest administrative actions" actions={<Link className="btn btn-sm" to="/logs?source=audit">Full audit trail</Link>}><DataTable rows={d.admin_activity} columns={[{ key: 'at', label: 'When', render: (r) => fmtDate(r.at, true) }, { key: 'admin', label: 'Administrator' }, { key: 'action', label: 'Action', render: (r) => title(r.action) }, { key: 'target', label: 'Target' }, { key: 'outcome', label: 'Outcome', render: (r) => <Badge value={r.outcome} /> }]} /></Card>}
      </>}
      {ev && <ActionDialog title={`Update: ${ev.title}`} confirmLabel="Save" requireReason={false} onClose={() => setEv(null)}
        onConfirm={async () => { const note = (document.getElementById('sec-note') as HTMLTextAreaElement)?.value ?? ''; await api('security.update', { p_id: ev.id, p_status: evStatus, p_note: note }); reload() }}>
        <KV items={[['Detail', <code className="code-sm">{JSON.stringify(ev.detail)}</code>], ['IP', ev.ip], ['First seen', fmtDate(ev.created_at, true)]]} />
        <label className="field"><span>Status</span><select value={evStatus} onChange={(e) => setEvStatus(e.target.value)}><option value="investigating">Investigating</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed (false positive)</option><option value="open">Open</option></select></label>
        <label className="field"><span>Investigation / resolution notes (required to resolve)</span><textarea id="sec-note" rows={3} defaultValue={ev.resolution_note ?? ''} /></label>
      </ActionDialog>}
    </>
  )
}

export function DependenciesPage() {
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('health.overview')
  const [running, setRunning] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null)
  const manifest = __DEPENDENCY_MANIFEST__
  const go = async (what: 'health' | 'deps') => {
    setRunning(what); setErr(null)
    try { what === 'health' ? await api('health.run') : await api('deps.scan', { apps: manifest.map((m) => ({ app: m.app, packages: m.packages.map((p) => ({ name: p.name, version: p.version })) })) }); reload() }
    catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setRunning(null) }
  }
  const groups = d ? (['supabase', 'edge_function', 'deployment'] as const).map((g) => ({ g, rows: d.latest.filter((h: any) => h.category === g) })) : []
  const latestScan = (app: string) => d?.dependency_scans.find((s: any) => s.app === app)
  return (
    <>
      <PageHeader title="System health" description="Checks run every 10 minutes by pg_cron through the platform-admin function, and on demand."
        actions={can('health.manage') && <><button className="btn btn-sm" disabled={!!running} onClick={() => go('health')}><Play size={14} />{running === 'health' ? 'Checking…' : 'Run health check'}</button><button className="btn btn-sm" disabled={!!running} onClick={() => go('deps')}><RefreshCw size={14} />{running === 'deps' ? 'Scanning…' : 'Scan dependencies'}</button></>} />
      {err && <div className="alert alert-error">{err}</div>}
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <PageLoading /> : d && <>
        <div className="kpis">
          <Kpi label="Services OK" value={`${d.latest.filter((h: any) => h.status === 'ok').length}/${d.latest.length}`} tone={d.latest.some((h: any) => h.status === 'down') ? 'bad' : 'good'} />
          <Kpi label="Down" value={fmtNum(d.latest.filter((h: any) => h.status === 'down').length)} tone={d.latest.some((h: any) => h.status === 'down') ? 'bad' : undefined} />
          <Kpi label="Cron failures (24h)" value={fmtNum(d.cron_failures_24h)} tone={d.cron_failures_24h ? 'warn' : undefined} />
          <Kpi label="Event backlog" value={fmtNum(d.event_backlog)} hint={`${d.event_failures} failed after retries`} tone={d.event_failures ? 'warn' : undefined} />
          <Kpi label="Build of this app" value={fmtDate(__BUILD_TIME__, true)} />
        </div>
        {!d.latest.length && <Note tone="warn">No health check has been recorded yet.</Note>}
        <div className="grid-2">{groups.map(({ g, rows }) => <Card key={g} title={g === 'supabase' ? 'Supabase services' : g === 'edge_function' ? 'Edge Functions' : 'Deployments'}>
          {rows.length ? <ul className="list">{rows.map((h: any) => <li key={h.component}><span>{h.component.replace('Edge function: ', '')}{h.detail?.error && <small className="text-bad"> {h.detail.error}</small>}{h.detail?.note && <small className="muted"> {h.detail.note}</small>}{h.detail?.state && <small className="muted"> {h.detail.state} {h.detail.commit}</small>}{h.detail?.missing && <small className="muted"> needs {h.detail.missing}</small>}</span>
            <span className="row-gap"><small className="muted">{h.latency_ms !== null ? `${h.latency_ms} ms · ` : ''}{fmtAgo(h.checked_at)}</small><Badge value={h.status} /></span></li>)}</ul> : <Empty title="No checks yet" />}</Card>)}
          <Card title="Health history (48h)"><HealthStrip rows={d.history} /></Card>
        </div>
        <Card title="Dependencies" subtitle="Versions resolved at build time from each app's lockfile. Advisories from OSV.dev. Nothing is updated automatically.">
          <div className="grid-2">{manifest.map((m) => { const s = latestScan(m.app); const vul = new Map((s?.vulnerabilities ?? []).map((v: any) => [v.package, v.ids]))
            return <div key={m.app}><h4>{m.app === 'acadamix' ? 'Acadamix (radx-os)' : 'RADX Control Center'}</h4>
              <p className="muted small">{s ? `Scanned ${fmtAgo(s.scanned_at)}: ${s.summary.vulnerable_packages} vulnerable of ${s.summary.packages} packages` : 'Not scanned yet'}</p>
              <DataTable rows={m.packages} pageSize={12} columns={[{ key: 'name', label: 'Package' }, { key: 'version', label: 'Installed' }, { key: 'declared', label: 'Declared' }, { key: 'dev', label: 'Type', render: (r) => (r.dev ? 'dev' : 'runtime') },
                { key: 'adv', label: 'Advisories', render: (r) => vul.has(r.name) ? <span className="text-bad">{(vul.get(r.name) as string[]).join(', ')}</span> : s ? <Badge value="ok" label="none" /> : '—' }]} /></div> })}</div>
          <Note>Safe update workflow: update on a branch, run the build and tests in GitHub Actions, review the pull request, then deploy. Production dependencies are never changed from here.</Note>
        </Card>
      </>}
    </>
  )
}

function HealthStrip({ rows }: { rows: any[] }) {
  const comps = Array.from(new Set(rows.filter((r) => !r.component.startsWith('Edge function')).map((r) => r.component))).slice(0, 8)
  if (!rows.length) return <Empty title="No history yet" />
  return <div className="hstrip">{comps.map((c) => <div key={c} className="hstrip-row"><span className="small">{c}</span><div className="hstrip-cells">{rows.filter((r) => r.component === c).slice(-48).map((r, i) => <i key={i} className={`hcell hcell-${r.status}`} title={`${fmtDate(r.checked_at, true)}: ${r.status}`} />)}</div></div>)}</div>
}
