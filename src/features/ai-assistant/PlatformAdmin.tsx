import { useCallback, useEffect, useState } from 'react'
import { Activity, Loader2, RefreshCw, Save, ShieldAlert } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { callAi, friendlyError, type HealthRow } from './api'

type Model = { id: string; purpose: string; provider: string; model_id: string; display_name: string; priority: number; is_enabled: boolean; input_cost_per_mtok: number; output_cost_per_mtok: number; notes: string | null }
type PlatformSettings = { service_enabled: boolean; chat_effort: string; max_output_tokens: number; default_daily_request_limit: number; default_monthly_token_limit: number; per_user_minute_limit: number; max_document_bytes: number; max_documents_per_school: number; usage_alert_percent: number }
type SchoolRow = { school_id: string; school_name: string; status: string; activated_at: string | null; daily_request_limit: number | null; monthly_token_limit: number | null; suspended_reason: string | null; requests: number | null; tokens: number | null; cost_usd: number | null; failed: number | null; documents: number }
type Overview = { settings: PlatformSettings; models: Model[]; health: HealthRow[]; totals: { requests: number; failed: number; input_tokens: number; output_tokens: number; cost_usd: number; avg_latency_ms: number }; errors: { error_code: string; count: number }[]; schools: SchoolRow[] }

const n = (v: number | null | undefined) => (v ?? 0).toLocaleString('en-IN')

/** RADX central administration. Server-side every RPC re-checks private.is_company_admin(). */
export default function PlatformAdmin({ schoolId, pushNotice }: { schoolId: string; pushNotice: (n: { tone: 'success' | 'warning' | 'error' | 'info'; title: string; body?: string }) => void }) {
  const [data, setData] = useState<Overview | null>(null)
  const [settings, setSettings] = useState<PlatformSettings | null>(null)
  const [checking, setChecking] = useState(false)
  const load = useCallback(async () => {
    const { data: d, error } = await supabase.rpc('ai_platform_overview', { p_days: 30 })
    if (error) { pushNotice({ tone: 'error', title: 'Platform overview failed', body: friendlyError(error).message }); return }
    setData(d as Overview); setSettings((d as Overview).settings)
  }, [pushNotice])
  useEffect(() => { void load() }, [load])

  const apply = (d: unknown, title: string) => { setData(d as Overview); setSettings((d as Overview).settings); pushNotice({ tone: 'success', title }) }
  const saveSettings = async () => {
    const { data: d, error } = await supabase.rpc('ai_platform_save_settings', { p: settings })
    if (error) pushNotice({ tone: 'error', title: 'Could not save platform settings', body: friendlyError(error).message }); else apply(d, 'Platform settings saved')
  }
  const saveModel = async (m: Model) => {
    const { data: d, error } = await supabase.rpc('ai_platform_save_model', { p_id: m.id, p_is_enabled: m.is_enabled, p_priority: m.priority, p_input_cost: m.input_cost_per_mtok, p_output_cost: m.output_cost_per_mtok })
    if (error) pushNotice({ tone: 'error', title: 'Could not save model', body: friendlyError(error).message }); else apply(d, `${m.display_name} saved`)
  }
  const saveSchool = async (s: SchoolRow, suspend: boolean) => {
    const reason = suspend ? window.prompt(`Reason for suspending AI for ${s.school_name}?`) || 'Suspended by RADX' : null
    const { data: d, error } = await supabase.rpc('ai_platform_set_school_limits', { p_school_id: s.school_id, p_daily_request_limit: s.daily_request_limit, p_monthly_token_limit: s.monthly_token_limit, p_suspend: suspend, p_reason: reason })
    if (error) pushNotice({ tone: 'error', title: 'Could not update school', body: friendlyError(error).message }); else apply(d, `${s.school_name} updated`)
  }
  const health = async () => {
    setChecking(true)
    try {
      const r = await callAi<{ models: { model: string; ok: boolean; latencyMs: number; detail: string }[]; embeddings: { ok: boolean; detail: string } }>('platform_health', schoolId)
      pushNotice({ tone: r.models.every(m => m.ok) && r.embeddings.ok ? 'success' : 'warning', title: 'Health check finished', body: [...r.models.map(m => `${m.model}: ${m.ok ? `ok (${m.latencyMs} ms)` : m.detail}`), `Embeddings: ${r.embeddings.detail}`].join(' · ') })
      await load()
    } catch (e) { pushNotice({ tone: 'error', title: 'Health check failed', body: friendlyError(e).message }) }
    setChecking(false)
  }

  if (!data || !settings) return <div className="ax-card"><Loader2 className="ai-spin" size={16} /> Loading platform…</div>
  const set = (k: keyof PlatformSettings, v: unknown) => setSettings({ ...settings, [k]: v })
  return <div className="ax-stack">
    <div className="ai-notice-box"><ShieldAlert size={16} /><p>RADX platform administration. Changes here affect every school. Model credentials are stored only as server secrets and are never shown here.</p></div>
    <div className="ai-kpis">
      <div className="ai-kpi"><span>Requests (30 days)</span><b>{n(data.totals.requests)}</b></div>
      <div className="ai-kpi"><span>Tokens (in / out)</span><b>{n(data.totals.input_tokens)} / {n(data.totals.output_tokens)}</b></div>
      <div className="ai-kpi"><span>Estimated model cost</span><b>${Number(data.totals.cost_usd).toFixed(2)}</b><small>excludes hosting and storage</small></div>
      <div className="ai-kpi"><span>Failed</span><b>{n(data.totals.failed)}</b></div>
      <div className="ai-kpi"><span>Avg latency</span><b>{data.totals.avg_latency_ms ? (data.totals.avg_latency_ms / 1000).toFixed(1) + ' s' : '—'}</b></div>
      <div className="ai-kpi"><span>Schools active</span><b>{data.schools.filter(s => s.status === 'active').length} / {data.schools.length}</b></div>
    </div>
    <div className="ax-card"><div className="ax-card-head"><h3>Service health</h3><button type="button" className="secondary-action" disabled={checking} onClick={() => void health()}>{checking ? <Loader2 className="ai-spin" size={14} /> : <Activity size={14} />} Run live check</button></div>
      <ul className="ai-health">{data.health.map(h => <li key={h.component}><span className={`ai-pill ai-pill-${h.status === 'operational' ? 'indexed' : h.status === 'degraded' ? 'processing' : 'failed'}`}>{h.status}</span> {h.component} <small className="ax-muted">{h.detail} · {new Date(h.checked_at).toLocaleString('en-IN')}</small></li>)}</ul>
      {!!data.errors.length && <><h3 style={{ marginTop: 12 }}>Errors (30 days)</h3><div className="ai-chip-row">{data.errors.map(e => <span key={e.error_code} className="ai-chip warn">{e.error_code}: {e.count}</span>)}</div></>}
    </div>
    <div className="ax-card"><h3>Global settings and quotas</h3>
      <div className="ax-form-grid">
        <label className="ax-check"><input type="checkbox" checked={settings.service_enabled} onChange={e => set('service_enabled', e.target.checked)} /> AI service enabled for all schools</label>
        <label>Answer effort<select value={settings.chat_effort} onChange={e => set('chat_effort', e.target.value)}><option value="low">Low (fastest, cheapest)</option><option value="medium">Medium</option><option value="high">High</option></select></label>
        <label>Default daily requests per school<input type="number" min={0} value={settings.default_daily_request_limit} onChange={e => set('default_daily_request_limit', Number(e.target.value))} /></label>
        <label>Default monthly tokens per school<input type="number" min={0} value={settings.default_monthly_token_limit} onChange={e => set('default_monthly_token_limit', Number(e.target.value))} /></label>
        <label>Requests per user per minute<input type="number" min={1} value={settings.per_user_minute_limit} onChange={e => set('per_user_minute_limit', Number(e.target.value))} /></label>
        <label>Max output tokens per answer<input type="number" min={1000} value={settings.max_output_tokens} onChange={e => set('max_output_tokens', Number(e.target.value))} /></label>
        <label>Max documents per school<input type="number" min={0} value={settings.max_documents_per_school} onChange={e => set('max_documents_per_school', Number(e.target.value))} /></label>
        <label>Usage alert at (%)<input type="number" min={1} max={100} value={settings.usage_alert_percent} onChange={e => set('usage_alert_percent', Number(e.target.value))} /></label>
      </div>
      <div className="ax-form-footer"><button type="button" className="primary-action" onClick={() => void saveSettings()}><Save size={14} /> Save platform settings</button></div>
    </div>
    <div className="ax-card"><h3>Models and routing</h3><p className="ax-muted">Enabled chat models are tried in priority order (lowest first); the next one is the fallback during outages. Costs are used for cost estimates.</p>
      <div className="ai-table-wrap"><table className="ai-table"><thead><tr><th>Model</th><th>Purpose</th><th>Enabled</th><th>Priority</th><th>$ / M input</th><th>$ / M output</th><th /></tr></thead>
        <tbody>{data.models.map(m => <ModelRow key={m.id} model={m} onSave={saveModel} />)}</tbody></table></div>
    </div>
    <div className="ax-card"><div className="ax-card-head"><h3>Schools</h3><button type="button" className="secondary-action" onClick={() => void load()}><RefreshCw size={13} /></button></div>
      <div className="ai-table-wrap"><table className="ai-table"><thead><tr><th>School</th><th>AI status</th><th>Requests</th><th>Tokens</th><th>Est. cost</th><th>Docs</th><th>Daily limit</th><th>Monthly tokens</th><th /></tr></thead>
        <tbody>{data.schools.map(s => <SchoolLimitRow key={s.school_id} school={s} onSave={saveSchool} />)}</tbody></table></div>
    </div>
  </div>
}

function ModelRow({ model, onSave }: { model: Model; onSave: (m: Model) => void }) {
  const [m, setM] = useState(model)
  useEffect(() => setM(model), [model])
  return <tr><td><b>{m.display_name}</b><small className="ax-block ax-muted ax-mono">{m.provider} · {m.model_id}</small></td><td>{m.purpose}</td>
    <td><input type="checkbox" checked={m.is_enabled} onChange={e => setM({ ...m, is_enabled: e.target.checked })} aria-label="Enabled" /></td>
    <td><input className="ai-num" type="number" value={m.priority} onChange={e => setM({ ...m, priority: Number(e.target.value) })} /></td>
    <td><input className="ai-num" type="number" step="0.01" value={m.input_cost_per_mtok} onChange={e => setM({ ...m, input_cost_per_mtok: Number(e.target.value) })} /></td>
    <td><input className="ai-num" type="number" step="0.01" value={m.output_cost_per_mtok} onChange={e => setM({ ...m, output_cost_per_mtok: Number(e.target.value) })} /></td>
    <td><button type="button" className="secondary-action" onClick={() => onSave(m)}><Save size={13} /></button></td></tr>
}

function SchoolLimitRow({ school, onSave }: { school: SchoolRow; onSave: (s: SchoolRow, suspend: boolean) => void }) {
  const [s, setS] = useState(school)
  useEffect(() => setS(school), [school])
  const num = (v: string) => (v === '' ? null : Number(v))
  return <tr><td><b>{s.school_name}</b><small className="ax-block ax-muted ax-mono">{s.school_id}</small></td>
    <td><span className={`ai-pill ai-pill-${s.status === 'active' ? 'indexed' : s.status === 'suspended' ? 'failed' : 'processing'}`}>{s.status}</span></td>
    <td>{n(s.requests)}</td><td>{n(s.tokens)}</td><td>${Number(s.cost_usd || 0).toFixed(2)}</td><td>{s.documents}</td>
    <td><input className="ai-num" type="number" placeholder="default" value={s.daily_request_limit ?? ''} onChange={e => setS({ ...s, daily_request_limit: num(e.target.value) })} /></td>
    <td><input className="ai-num" type="number" placeholder="default" value={s.monthly_token_limit ?? ''} onChange={e => setS({ ...s, monthly_token_limit: num(e.target.value) })} /></td>
    <td className="ai-row-actions"><button type="button" className="secondary-action" onClick={() => onSave(s, false)}><Save size={13} /> {s.status === 'suspended' ? 'Lift suspension' : 'Save'}</button>
      {s.status !== 'suspended' && <button type="button" className="ax-danger-button" onClick={() => onSave(s, true)}>Suspend</button>}</td></tr>
}
