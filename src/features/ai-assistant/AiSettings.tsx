import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Loader2, PauseCircle, PlayCircle, Plug, RefreshCw, ShieldCheck, Sparkles, XCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { callAi, friendlyError, type Capability, type HealthRow } from './api'
import ChartView from './ChartView'
import DocumentsManager from './DocumentsManager'
import PlatformAdmin from './PlatformAdmin'
import './ai.css'

type CapRow = { code: Capability; label: string; description: string; required_pages: string[]; enabled: boolean }
type RoleRow = { role: string; enabled: boolean; capabilities: Capability[]; pages: string[]; users: number }
type Setup = {
  settings: { status: 'inactive' | 'active' | 'paused' | 'suspended'; setup_step: number; retention_days: number; terms_accepted_at: string | null; activated_at: string | null; last_verified_at: string | null; last_verification: Verification | null; suspended_reason?: string | null }
  capabilities: CapRow[]
  roles: RoleRow[]
  sources: { source_key: string; status: string; record_count: number | null; detail: string | null; checked_at: string }[]
  documents: { count: number; indexed: number; bytes: number; max_documents: number; max_bytes: number }
  platform: { service_enabled: boolean; notice: string; health: HealthRow[] }
}
type Verification = { ok: boolean; checked_at: string; checks: { key: string; label: string; ok: boolean; detail: string; required: boolean }[] }
type Usage = {
  totals: { requests: number; failed: number; input_tokens: number; output_tokens: number; avg_latency_ms: number; active_users: number }
  daily: { day: string; requests: number; tokens: number; failed: number }[]
  quota: { daily_request_limit: number; requests_today: number; monthly_token_limit: number; tokens_this_month: number; alert_percent: number }
  recent: { created_at: string; request_kind: string; status: string; error_code: string | null; tokens: number; latency_ms: number | null; tool_calls: number; role: string | null }[]
  documents: { count: number; bytes: number; chunks: number; failed: number }
  conversations: number
}

const STEPS = ['Activate AI', 'School connection', 'Permissions', 'Capabilities', 'Knowledge documents', 'Review & activate', 'Ready']
const ROLE_DEFAULTS: Record<string, Capability[]> = {
  Principal: ['school_info', 'student_analytics', 'attendance', 'academic_performance', 'examination', 'timetable', 'people', 'seating', 'reports', 'documents', 'workflows'],
  'Assistant Principal': ['school_info', 'student_analytics', 'attendance', 'academic_performance', 'examination', 'timetable', 'people', 'seating', 'reports', 'documents'],
  Correspondent: ['school_info', 'reports', 'fee_analysis', 'documents'],
  'Academic Director': ['school_info', 'student_analytics', 'attendance', 'academic_performance', 'examination', 'timetable', 'seating', 'reports', 'documents'],
  'Accountant-Staff': ['school_info', 'fee_analysis', 'reports', 'documents'],
  'Cashier-Staff': ['fee_analysis', 'documents'],
  Staff: ['school_info', 'documents'],
}
const fmtNum = (n: number) => n.toLocaleString('en-IN')
const fmtBytes = (b: number) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB')
const STATUS_LABEL = { inactive: 'Not activated', active: 'Connected', paused: 'Paused', suspended: 'Suspended by RADX' }

export default function AiSettings({ schoolId, schoolName, pushNotice, onOpenAssistant }: {
  schoolId: string; schoolName: string
  pushNotice: (n: { tone: 'success' | 'warning' | 'error' | 'info'; title: string; body?: string }) => void
  onOpenAssistant: () => void
}) {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState<'setup' | 'dashboard' | 'documents' | 'platform'>('setup')
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('ai_get_school_setup', { p_school_id: schoolId })
    if (error) { setLoadError(friendlyError(error).message); return null }
    setLoadError(''); setSetup(data as Setup)
    return data as Setup
  }, [schoolId])
  useEffect(() => {
    void load().then(s => { if (s?.settings.status === 'active' || s?.settings.status === 'paused') setTab('dashboard') })
    supabase.rpc('ai_platform_is_admin').then(({ data }) => setIsPlatformAdmin(data === true))
  }, [load])

  if (loadError) return <div className="ax-empty-state ax-error-state"><XCircle size={20} /><div><b>AI settings could not load</b><p>{loadError}</p><button type="button" className="secondary-action" onClick={() => void load()}><RefreshCw size={14} /> Retry</button></div></div>
  if (!setup) return <div className="ax-card ax-skeleton"><Loader2 className="ai-spin" size={16} /> Loading AI settings…</div>

  const s = setup.settings
  return <div className="ax-stack">
    <div className="ax-card ai-status-card">
      <div className="ai-status-left"><div className={`ai-status-dot ai-dot-${s.status}`} /><div><h3>Acadamix AI · {STATUS_LABEL[s.status]}</h3>
        <p className="ax-muted">{s.status === 'active' ? `Active since ${s.activated_at ? new Date(s.activated_at).toLocaleDateString('en-IN') : '—'} · last verified ${s.last_verified_at ? new Date(s.last_verified_at).toLocaleString('en-IN') : '—'}` : s.status === 'suspended' ? (s.suspended_reason || 'Contact RADX support.') : 'Follow the setup steps to activate the AI Assistant for your school.'}</p></div></div>
      <div className="ai-tabs" role="tablist">
        {(['setup', 'dashboard', 'documents'] as const).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t === 'setup' ? 'Setup' : t === 'dashboard' ? 'Dashboard' : 'Documents'}</button>)}
        {isPlatformAdmin && <button type="button" role="tab" aria-selected={tab === 'platform'} className={tab === 'platform' ? 'active' : ''} onClick={() => setTab('platform')}>RADX Platform</button>}
      </div>
    </div>
    {tab === 'setup' && <SetupWizard schoolId={schoolId} schoolName={schoolName} setup={setup} setSetup={setSetup} reload={load} pushNotice={pushNotice} onOpenAssistant={onOpenAssistant} onDashboard={() => setTab('dashboard')} />}
    {tab === 'dashboard' && <Dashboard schoolId={schoolId} setup={setup} setSetup={setSetup} reload={load} pushNotice={pushNotice} onEdit={() => setTab('setup')} />}
    {tab === 'documents' && <DocumentsManager schoolId={schoolId} onError={m => pushNotice({ tone: 'error', title: 'Document action failed', body: m })} onSuccess={m => pushNotice({ tone: 'success', title: m })} />}
    {tab === 'platform' && isPlatformAdmin && <PlatformAdmin schoolId={schoolId} pushNotice={pushNotice} />}
  </div>
}

function HealthList({ health, serviceEnabled }: { health: HealthRow[]; serviceEnabled: boolean }) {
  const label: Record<string, string> = { llm: 'AI model', embeddings: 'Document search', database: 'School data connection', documents: 'Document processing' }
  return <ul className="ai-health">
    <li><span className={`ai-pill ai-pill-${serviceEnabled ? 'indexed' : 'failed'}`}>{serviceEnabled ? 'Available' : 'Off'}</span> Central AI service</li>
    {health.map(h => <li key={h.component}><span className={`ai-pill ai-pill-${h.status === 'operational' ? 'indexed' : h.status === 'degraded' ? 'processing' : 'failed'}`}>{h.status.replace('_', ' ')}</span> {label[h.component] || h.component}<small className="ax-muted"> · checked {new Date(h.checked_at).toLocaleString('en-IN')}</small></li>)}
    {!health.length && <li className="ax-muted">No health check has run yet. Run the connection check.</li>}
  </ul>
}

function SetupWizard({ schoolId, schoolName, setup, setSetup, reload, pushNotice, onOpenAssistant, onDashboard }: {
  schoolId: string; schoolName: string; setup: Setup; setSetup: (s: Setup) => void; reload: () => Promise<Setup | null>
  pushNotice: (n: { tone: 'success' | 'warning' | 'error' | 'info'; title: string; body?: string }) => void; onOpenAssistant: () => void; onDashboard: () => void
}) {
  const s = setup.settings
  const [step, setStep] = useState(() => (s.status === 'active' ? 7 : Math.min(Math.max(s.setup_step, 1), 6)))
  const [terms, setTerms] = useState(!!s.terms_accepted_at)
  const [caps, setCaps] = useState<Capability[]>(() => {
    const on = setup.capabilities.filter(c => c.enabled).map(c => c.code)
    return on.length ? on : ['school_info', 'student_analytics', 'attendance', 'academic_performance', 'examination', 'timetable', 'people', 'fee_analysis', 'transport', 'seating', 'reports', 'documents']
  })
  const [roles, setRoles] = useState<RoleRow[]>(() => setup.roles.map(r => ({ ...r, capabilities: r.capabilities.length ? r.capabilities : ROLE_DEFAULTS[r.role] || [] })))
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verification, setVerification] = useState<Verification | null>(s.last_verification)
  const capLabel = useMemo(() => Object.fromEntries(setup.capabilities.map(c => [c.code, c])), [setup.capabilities])
  const fresh = !!verification?.ok && !!s.last_verified_at && Date.now() - new Date(verification.checked_at).getTime() < 15 * 60_000

  const save = async (nextStep: number) => {
    setSaving(true)
    const { data, error } = await supabase.rpc('ai_save_school_setup', {
      p_school_id: schoolId, p_capabilities: caps, p_roles: roles.map(r => ({ role: r.role, enabled: r.enabled, capabilities: r.capabilities.filter(c => caps.includes(c)) })),
      p_retention_days: s.retention_days, p_accept_terms: terms, p_setup_step: nextStep,
    })
    setSaving(false)
    if (error) { pushNotice({ tone: 'error', title: 'Could not save AI setup', body: friendlyError(error).message }); return false }
    setSetup(data as Setup)
    return true
  }
  const next = async () => { if (await save(step + 1)) setStep(step + 1) }

  const verify = async () => {
    setVerifying(true)
    try {
      const v = await callAi<Verification>('verify', schoolId)
      setVerification(v); await reload()
      pushNotice(v.ok ? { tone: 'success', title: 'Connection verified', body: 'The AI model, document search and your school data are reachable.' } : { tone: 'warning', title: 'Connection check found problems', body: v.checks.filter(c => !c.ok && c.required).map(c => `${c.label}: ${c.detail}`).join(' · ') })
    } catch (e) {
      const err = friendlyError(e)
      setVerification({ ok: false, checked_at: new Date().toISOString(), checks: [{ key: 'service', label: 'Central AI service', ok: false, detail: err.message, required: true }] })
      pushNotice({ tone: 'error', title: 'AI service unreachable', body: err.message })
    }
    setVerifying(false)
  }

  const activate = async () => {
    setSaving(true)
    const { data, error } = await supabase.rpc('ai_set_school_status', { p_school_id: schoolId, p_status: 'active' })
    setSaving(false)
    if (error) { pushNotice({ tone: 'error', title: 'Activation failed', body: friendlyError(error).message }); return }
    setSetup(data as Setup); setStep(7)
    pushNotice({ tone: 'success', title: 'Acadamix AI is active', body: 'Permitted users now see the AI Assistant.' })
  }

  const toggleCap = (c: Capability) => setCaps(list => (list.includes(c) ? list.filter(x => x !== c) : [...list, c]))
  const toggleRoleCap = (role: string, c: Capability) => setRoles(list => list.map(r => (r.role === role ? { ...r, capabilities: r.capabilities.includes(c) ? r.capabilities.filter(x => x !== c) : [...r.capabilities, c] } : r)))
  const missingPages = (role: RoleRow, c: Capability) => {
    const req = capLabel[c]?.required_pages || []
    return req.length > 0 && !req.some(p => role.pages.includes(p))
  }

  return <div className="ax-card ai-wizard">
    <ol className="ai-steps">{STEPS.map((label, i) => <li key={label} className={i + 1 === step ? 'current' : i + 1 < step ? 'done' : ''}><span>{i + 1 < step ? <CheckCircle2 size={14} /> : i + 1}</span>{label}</li>)}</ol>
    <div className="ai-step-body">
      {step === 1 && <>
        <h3>Activate the AI Assistant</h3>
        <p className="ax-muted">Acadamix AI runs on the central RADX AI platform. There is nothing to install and no keys or model settings to enter.</p>
        <HealthList health={setup.platform.health} serviceEnabled={setup.platform.service_enabled} />
        <div className="ai-notice-box"><ShieldCheck size={16} /><p>{setup.platform.notice}</p></div>
        <label className="ax-check"><input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} /> I have read the AI terms and privacy notice and enable the AI Assistant for {schoolName}.</label>
      </>}
      {step === 2 && <>
        <h3>Automatic school connection</h3>
        <p className="ax-muted">Your school was identified from your Admin sign-in. The assistant reads Acadamix modules through secure, permission-checked backend services. No database or model credentials are needed.</p>
        <dl className="ai-kv"><dt>School</dt><dd>{schoolName}</dd><dt>School ID</dt><dd className="ax-mono">{schoolId}</dd><dt>Data access</dt><dd>Live records, read with each user’s own Acadamix permissions</dd><dt>Isolation</dt><dd>Conversations, documents and usage are stored for this school only</dd></dl>
        {!!setup.sources.length && <SourceTable sources={setup.sources} labels={capLabel} />}
      </>}
      {step === 3 && <>
        <h3>Who can use AI</h3>
        <p className="ax-muted">You (Admin) always have access. Choose which roles may use the assistant. Existing Roles & Permissions still apply: a role only gets AI answers for modules it can already open.</p>
        <div className="ai-role-list">{roles.map(r => <label key={r.role} className="ai-role-row"><input type="checkbox" checked={r.enabled} onChange={e => setRoles(list => list.map(x => (x.role === r.role ? { ...x, enabled: e.target.checked } : x)))} />
          <div><b>{r.role}</b><small className="ax-muted">{r.users} active user{r.users === 1 ? '' : 's'} · {r.pages.length ? `${r.pages.length} app pages` : 'no page template saved'}</small></div></label>)}</div>
        <p className="ax-muted ax-small">Teachers are not offered AI access in this version because their data access is limited to their own classes.</p>
      </>}
      {step === 4 && <>
        <h3>AI capabilities</h3>
        <p className="ax-muted">Turn on what the assistant may help with at your school, then fine-tune each enabled role.</p>
        <div className="ai-cap-grid">{setup.capabilities.map(c => <label key={c.code} className={`ai-cap ${caps.includes(c.code) ? 'on' : ''}`}><input type="checkbox" checked={caps.includes(c.code)} onChange={() => toggleCap(c.code)} /><div><b>{c.label}</b><small>{c.description}</small></div></label>)}</div>
        {roles.filter(r => r.enabled).map(r => <div key={r.role} className="ai-role-caps"><b>{r.role}</b><div>{caps.map(c => <label key={c} className={`ai-chip ${r.capabilities.includes(c) ? 'on' : ''}${missingPages(r, c) ? ' warn' : ''}`} title={missingPages(r, c) ? `This role has none of these pages: ${capLabel[c]?.required_pages.join(', ')}` : ''}>
          <input type="checkbox" checked={r.capabilities.includes(c)} onChange={() => toggleRoleCap(r.role, c)} />{capLabel[c]?.label}{missingPages(r, c) && <AlertTriangle size={11} />}</label>)}</div></div>)}
      </>}
      {step === 5 && <>
        <h3>Knowledge documents (optional)</h3>
        <p className="ax-muted">Upload approved school documents so the assistant can answer policy questions with the document name as its source. You can skip this and add documents later.</p>
        {!caps.includes('documents') && <div className="ai-notice-box"><AlertTriangle size={16} /><p>“Document-based assistance” is turned off in step 4, so uploaded documents will not be used until you enable it.</p></div>}
        <DocumentsManager schoolId={schoolId} onError={m => pushNotice({ tone: 'error', title: 'Upload failed', body: m })} onSuccess={m => pushNotice({ tone: 'success', title: m })} />
      </>}
      {step === 6 && <>
        <h3>Review and activate</h3>
        <dl className="ai-kv">
          <dt>Capabilities</dt><dd>{caps.map(c => capLabel[c]?.label).join(', ') || 'None'}</dd>
          <dt>Roles</dt><dd>Admin{roles.filter(r => r.enabled).map(r => `, ${r.role}`).join('')}</dd>
          <dt>Documents</dt><dd>{setup.documents.indexed} ready of {setup.documents.count}</dd>
          <dt>Retention</dt><dd>Conversations deleted after {s.retention_days} days</dd>
        </dl>
        <div className="ai-verify">
          <button type="button" className="secondary-action" onClick={() => void verify()} disabled={verifying}>{verifying ? <Loader2 className="ai-spin" size={14} /> : <Plug size={14} />} Run connection check</button>
          {verification && <ul className="ai-checks">{verification.checks.map(c => <li key={c.key} className={c.ok ? 'ok' : c.required ? 'bad' : 'warn'}>{c.ok ? <CheckCircle2 size={14} /> : c.required ? <XCircle size={14} /> : <AlertTriangle size={14} />}<b>{c.label}</b><span>{c.detail}</span></li>)}</ul>}
          {verification && !verification.ok && <p className="ax-error-text">AI cannot be activated until the required checks pass. Nothing has been switched on. Use Retry after the issue is fixed.</p>}
        </div>
      </>}
      {step === 7 && <>
        <div className="ai-ready"><Sparkles size={28} /><h3>{s.status === 'active' ? 'Acadamix AI is connected' : 'Setup saved'}</h3>
          <p className="ax-muted">{s.status === 'active' ? 'Permitted users see the “Ask AI” button on every page and the AI page in the menu.' : 'Activate from the Dashboard when you are ready.'}</p>
          <div className="ax-inline-actions"><button type="button" className="primary-action" onClick={onOpenAssistant}><Sparkles size={14} /> Open AI Assistant</button><button type="button" className="secondary-action" onClick={onDashboard}><Activity size={14} /> View dashboard</button><button type="button" className="secondary-action" onClick={() => setStep(3)}>Edit permissions</button></div></div>
      </>}
    </div>
    {step < 7 && <div className="ax-form-footer">
      {step > 1 && <button type="button" className="secondary-action" onClick={() => setStep(step - 1)}><ChevronLeft size={14} /> Back</button>}
      {step < 6 && <button type="button" className="primary-action" disabled={saving || (step === 1 && (!terms || !setup.platform.service_enabled)) || (step === 4 && !caps.length)} onClick={() => void next()}>{saving ? <Loader2 className="ai-spin" size={14} /> : null} Save and continue <ChevronRight size={14} /></button>}
      {step === 6 && <button type="button" className="primary-action" disabled={saving || !fresh || s.status === 'suspended'} onClick={() => void activate()} title={!fresh ? 'Run a successful connection check first' : ''}><CheckCircle2 size={14} /> Activate AI</button>}
    </div>}
  </div>
}

function SourceTable({ sources, labels }: { sources: Setup['sources']; labels: Record<string, CapRow> }) {
  return <div className="ai-table-wrap"><table className="ai-table"><thead><tr><th>Module</th><th>Status</th><th>Records</th><th>Checked</th></tr></thead>
    <tbody>{sources.map(s => <tr key={s.source_key}><td>{labels[s.source_key]?.label || s.source_key}</td><td><span className={`ai-pill ai-pill-${s.status === 'connected' ? 'indexed' : s.status === 'error' ? 'failed' : 'processing'}`}>{s.status}</span></td><td>{s.record_count ?? '—'}</td><td>{new Date(s.checked_at).toLocaleString('en-IN')}</td></tr>)}</tbody></table></div>
}

function Dashboard({ schoolId, setup, setSetup, reload, pushNotice, onEdit }: {
  schoolId: string; setup: Setup; setSetup: (s: Setup) => void; reload: () => Promise<Setup | null>
  pushNotice: (n: { tone: 'success' | 'warning' | 'error' | 'info'; title: string; body?: string }) => void; onEdit: () => void
}) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [usageError, setUsageError] = useState('')
  const [busy, setBusy] = useState(false)
  const s = setup.settings
  const loadUsage = useCallback(async () => {
    const { data, error } = await supabase.rpc('ai_get_school_usage', { p_school_id: schoolId, p_days: 30 })
    if (error) setUsageError(friendlyError(error).message); else { setUsage(data as Usage); setUsageError('') }
  }, [schoolId])
  useEffect(() => { void loadUsage() }, [loadUsage])

  const setStatus = async (status: 'active' | 'paused') => {
    setBusy(true)
    if (status === 'active') {
      try { const v = await callAi<Verification>('verify', schoolId); if (!v.ok) { pushNotice({ tone: 'warning', title: 'Connection check failed', body: v.checks.filter(c => !c.ok && c.required).map(c => `${c.label}: ${c.detail}`).join(' · ') }); setBusy(false); await reload(); return } }
      catch (e) { pushNotice({ tone: 'error', title: 'AI service unreachable', body: friendlyError(e).message }); setBusy(false); return }
    }
    const { data, error } = await supabase.rpc('ai_set_school_status', { p_school_id: schoolId, p_status: status })
    setBusy(false)
    if (error) { pushNotice({ tone: 'error', title: 'Could not change AI status', body: friendlyError(error).message }); return }
    setSetup(data as Setup)
    pushNotice({ tone: 'success', title: status === 'active' ? 'AI Assistant resumed' : 'AI Assistant paused', body: status === 'paused' ? 'Users no longer see the assistant. Data and settings are kept.' : undefined })
  }
  const saveRetention = async (days: number) => {
    const { data, error } = await supabase.rpc('ai_save_school_setup', {
      p_school_id: schoolId, p_capabilities: setup.capabilities.filter(c => c.enabled).map(c => c.code),
      p_roles: setup.roles.map(r => ({ role: r.role, enabled: r.enabled, capabilities: r.capabilities })), p_retention_days: days, p_accept_terms: null, p_setup_step: null,
    })
    if (error) pushNotice({ tone: 'error', title: 'Could not save retention', body: friendlyError(error).message })
    else { setSetup(data as Setup); pushNotice({ tone: 'success', title: `Conversations will be kept for ${days} days` }) }
  }

  const q = usage?.quota
  const reqPct = q && q.daily_request_limit ? Math.round((q.requests_today / q.daily_request_limit) * 100) : 0
  const tokPct = q && q.monthly_token_limit ? Math.round((q.tokens_this_month / q.monthly_token_limit) * 100) : 0
  return <div className="ax-stack">
    {usageError && <div className="ax-empty-state ax-error-state"><XCircle size={18} /><div><b>Usage could not load</b><p>{usageError}</p></div></div>}
    {(reqPct >= (q?.alert_percent || 80) || tokPct >= (q?.alert_percent || 80)) && <div className="ai-notice-box ai-warn"><AlertTriangle size={16} /><p>Your school has used {Math.max(reqPct, tokPct)}% of an AI usage limit. When a limit is reached the assistant pauses until it resets; the rest of Acadamix is unaffected.</p></div>}
    <div className="ai-kpis">
      <Kpi label="Status" value={STATUS_LABEL[s.status]} tone={s.status === 'active' ? 'ok' : 'warn'} />
      <Kpi label="AI requests (30 days)" value={usage ? fmtNum(usage.totals.requests) : '—'} />
      <Kpi label="Today" value={q ? `${fmtNum(q.requests_today)} / ${fmtNum(q.daily_request_limit)}` : '—'} hint="requests / daily limit" />
      <Kpi label="Tokens this month" value={q ? `${fmtNum(q.tokens_this_month)}` : '—'} hint={q ? `of ${fmtNum(q.monthly_token_limit)} (${tokPct}%)` : ''} />
      <Kpi label="Avg response time" value={usage?.totals.avg_latency_ms ? `${(usage.totals.avg_latency_ms / 1000).toFixed(1)} s` : '—'} />
      <Kpi label="Failed requests" value={usage ? fmtNum(usage.totals.failed) : '—'} tone={usage?.totals.failed ? 'warn' : undefined} />
      <Kpi label="Documents" value={usage ? `${usage.documents.count}` : '—'} hint={usage ? `${fmtBytes(usage.documents.bytes)} · ${usage.documents.chunks} sections` : ''} />
      <Kpi label="Active users (30 days)" value={usage ? fmtNum(usage.totals.active_users) : '—'} />
    </div>
    <div className="ax-grid-2">
      <div className="ax-card"><div className="ax-card-head"><h3>Daily usage</h3><button type="button" className="secondary-action" onClick={() => void loadUsage()}><RefreshCw size={13} /></button></div>
        {usage && <ChartView chart={{ title: 'AI requests per day (last 30 days)', type: 'bar', labels: usage.daily.map(d => d.day.slice(5)), series: [{ name: 'Requests', values: usage.daily.map(d => d.requests) }, { name: 'Failed', values: usage.daily.map(d => d.failed) }] }} height={200} />}
      </div>
      <div className="ax-card"><div className="ax-card-head"><h3>Service health</h3></div><HealthList health={setup.platform.health} serviceEnabled={setup.platform.service_enabled} />
        <div className="ax-inline-actions" style={{ marginTop: 12 }}>
          {s.status === 'active' && <button type="button" className="secondary-action" disabled={busy} onClick={() => void setStatus('paused')}><PauseCircle size={14} /> Pause AI</button>}
          {(s.status === 'paused' || s.status === 'inactive') && <button type="button" className="primary-action" disabled={busy || !s.terms_accepted_at} onClick={() => void setStatus('active')}>{busy ? <Loader2 className="ai-spin" size={14} /> : <PlayCircle size={14} />} Verify and activate</button>}
          <button type="button" className="secondary-action" onClick={onEdit}>Edit capabilities and roles</button>
        </div>
      </div>
    </div>
    <div className="ax-grid-2">
      <div className="ax-card"><h3>Enabled capabilities</h3><div className="ai-chip-row">{setup.capabilities.filter(c => c.enabled).map(c => <span key={c.code} className="ai-chip on">{c.label}</span>)}</div>
        <h3 style={{ marginTop: 14 }}>Authorised roles</h3><div className="ai-chip-row"><span className="ai-chip on">Admin</span>{setup.roles.filter(r => r.enabled).map(r => <span key={r.role} className="ai-chip on">{r.role}</span>)}</div></div>
      <div className="ax-card"><h3>Conversation retention</h3><p className="ax-muted">Conversations are deleted automatically after this period. Users can delete their own conversations at any time.</p>
        <label>Keep conversations for<select value={s.retention_days} onChange={e => void saveRetention(Number(e.target.value))}>{[30, 90, 180, 365, 730].map(d => <option key={d} value={d}>{d} days</option>)}</select></label></div>
    </div>
    <div className="ax-card"><h3>Recent AI activity</h3>
      {usage && !usage.recent.length && <p className="ax-muted">No AI activity yet.</p>}
      {usage && !!usage.recent.length && <div className="ai-table-wrap"><table className="ai-table"><thead><tr><th>Time</th><th>Type</th><th>Role</th><th>Result</th><th>Tokens</th><th>Tools</th><th>Time taken</th></tr></thead>
        <tbody>{usage.recent.map((r, i) => <tr key={i}><td>{new Date(r.created_at).toLocaleString('en-IN')}</td><td>{r.request_kind}</td><td>{r.role || '—'}</td><td><span className={`ai-pill ai-pill-${r.status === 'success' ? 'indexed' : r.status === 'stopped' ? 'processing' : 'failed'}`}>{r.status}{r.error_code ? ` · ${r.error_code}` : ''}</span></td><td>{fmtNum(r.tokens)}</td><td>{r.tool_calls}</td><td>{r.latency_ms ? (r.latency_ms / 1000).toFixed(1) + ' s' : '—'}</td></tr>)}</tbody></table></div>}
    </div>
  </div>
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'ok' | 'warn' }) {
  return <div className={`ai-kpi${tone ? ' ai-kpi-' + tone : ''}`}><span>{label}</span><b>{value}</b>{hint && <small>{hint}</small>}</div>
}
