import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { fmtBytes, fmtNum } from '../lib/format'
import { useApi } from '../lib/useApi'
import { ActionDialog, Badge, Card, DataTable, ErrorState, Kpi, Loading, Note, PageHeader } from '../components/ui'
import { Field, fmtLimit, toast, useAsk } from './subscriptions/shared'

const MATURITY: Record<string, [string, string]> = { standard: ['active', 'Standard'], experimental: ['pending', 'Early version'], needs_model: ['high', 'Needs a separate model'] }
const update = (action: string, params: Record<string, unknown>, reason: string) => api('safety.update', { p_action: action, p_params: params, p_reason: reason })

/** Release of Campus Safety, the detections on offer, and usage per school. RADX staff never see footage, places or incident details. */
export default function SafetyPage() {
  const { can } = useAuth(); const manage = can('safety.manage'); const { data: d, error, loading, reload } = useApi<any>('safety.overview'); const [ask, dialog] = useAsk(); const [edit, setEdit] = useState<any>(null)
  if (error) return <ErrorState error={error} retry={reload} />
  if (loading && !d) return <Loading />
  const on = d.settings?.is_available, schools = d.schools as any[], sum = (k: string) => schools.reduce((t, s) => t + Number(s[k] ?? 0), 0)
  const limit = (s: any, k: string, unit: string) => { const v = s.limits?.[k]; return v === null || v === undefined ? '' : ` of ${fmtLimit(unit, v, Number(v) < 0)}` }
  return <>
    <PageHeader title="Campus Safety" description="Release the module, choose the detections and watch usage. Footage and incident details stay with each school."
      actions={manage && <button className={on ? 'btn btn-danger' : 'btn btn-primary'} onClick={() => ask({ title: on ? 'Turn Campus Safety off for every school?' : 'Make Campus Safety available?', danger: on, confirmLabel: on ? 'Turn off' : 'Make available', description: on ? 'It disappears from every school and all detection stops. Nothing is deleted.' : 'Only schools whose package or exception includes it can use it.', run: async (r) => { await update('settings', { is_available: !on }, r); toast(on ? 'Campus Safety is off' : 'Campus Safety is available'); reload() } })}>{on ? 'Turn off for everyone' : 'Make available'}</button>} />
    {!on && <Note tone="warn">Schools do not see this module yet. Before release: set its features and limits on the packages, price the add-ons, and complete a legal review of CCTV and student data.</Note>}
    {!d.health.worker_secret && <Note tone="warn">The delivery worker has no secret, so browser and email alerts cannot be sent.</Note>}
    <div className="kpi-grid">
      <Kpi label="Schools using it" value={fmtNum(schools.filter((s) => s.activated && s.active).length)} hint={`${fmtNum(schools.filter((s) => s.entitled).length)} have it in their package`} /><Kpi label="Cameras online" value={`${fmtNum(sum('cameras_online'))} / ${fmtNum(sum('cameras'))}`} />
      <Kpi label="Gateways online" value={`${fmtNum(sum('gateways_online'))} / ${fmtNum(sum('gateways'))}`} tone={sum('gateways_online') < sum('gateways') ? 'warn' : undefined} /><Kpi label="Failed deliveries, 24 hours" value={fmtNum(d.health.failed_24h)} hint={`${fmtNum(d.health.deliveries_waiting)} waiting`} tone={d.health.failed_24h ? 'bad' : undefined} />
    </div>
    <Card title="Schools" subtitle="Limits come from the package, add-ons and exceptions."><DataTable rows={schools} searchKeys={['school_name', 'school_id', 'plan']} exportName="campus-safety-usage" columns={[
      { key: 'school_name', label: 'School', sort: (s) => s.school_name, render: (s) => <Link to={`/p/acadamix/schools/${encodeURIComponent(s.school_id)}`}>{s.school_name}</Link> }, { key: 'plan', label: 'Package' },
      { key: 'entitled', label: 'State', render: (s) => <Badge value={!s.entitled ? 'disabled' : s.active && s.activated ? 'active' : 'pending'} label={!s.entitled ? 'Not in package' : !s.active ? 'Paused' : s.activated ? 'In use' : 'Not set up'} />, csv: (s) => s.entitled && s.active && s.activated ? 'In use' : 'Not in use' },
      { key: 'cameras', label: 'Cameras', align: 'right', sort: (s) => s.cameras, render: (s) => <>{fmtNum(s.cameras)}{limit(s, 'safety_cameras', 'count')}</> }, { key: 'gateways', label: 'Gateways online', align: 'right', render: (s) => `${s.gateways_online} / ${s.gateways}` },
      { key: 'processing_hours', label: 'AI hours this month', align: 'right', sort: (s) => Number(s.processing_hours), render: (s) => <>{fmtNum(Math.round(Number(s.processing_hours)))}{limit(s, 'safety_processing_hours_month', 'count')}</> },
      { key: 'evidence_bytes', label: 'Evidence', align: 'right', sort: (s) => Number(s.evidence_bytes), render: (s) => <>{fmtBytes(s.evidence_bytes)}{limit(s, 'safety_evidence_bytes', 'bytes')}</> },
      { key: 'alerts_30d', label: 'Alerts, 30 days', align: 'right', sort: (s) => s.alerts_30d, render: (s) => <>{fmtNum(s.alerts_30d)} <span className="muted">({fmtNum(s.false_30d)} false)</span></> }]} /></Card>
    <Card title="Detections" subtitle="Starting values for every school. Each school can change its own."><DataTable rows={d.categories} columns={[
      { key: 'name', label: 'Detection', render: (c) => <><strong>{c.name}</strong><div className="small muted">{c.description}</div></> }, { key: 'maturity', label: 'Quality', render: (c) => <Badge value={MATURITY[c.maturity]?.[0]} label={MATURITY[c.maturity]?.[1] ?? c.maturity} /> },
      { key: 'is_offered', label: 'Offered', render: (c) => (c.is_offered ? 'Yes' : 'No') }, { key: 'default_enabled', label: 'On at start', render: (c) => (c.default_enabled ? 'Yes' : 'No') }, { key: 'default_priority', label: 'Priority' }, { key: 'default_confidence', label: 'Confidence', align: 'right', render: (c) => `${Math.round(c.default_confidence * 100)}%` },
      { key: 'category_key', label: '', render: (c) => manage && <button className="btn btn-sm" onClick={() => setEdit(c)}>Edit</button> }]} /></Card>
    {edit && <Edit c={edit} onClose={() => setEdit(null)} onDone={reload} />}{dialog}
  </>
}
function Edit({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ is_offered: c.is_offered, default_enabled: c.default_enabled, default_priority: c.default_priority, default_confidence: Number(c.default_confidence), default_persist_seconds: c.default_persist_seconds, default_cooldown_seconds: c.default_cooldown_seconds })
  return <ActionDialog title={c.name} confirmLabel="Save" description="Applies to schools that did not set their own value." onClose={onClose} onConfirm={async (r) => { await update('category', { category_key: c.category_key, ...f }, r); toast('Detection saved'); onDone() }}>
    <label className="check"><input type="checkbox" checked={f.is_offered} onChange={(e) => setF({ ...f, is_offered: e.target.checked })} /> Offered to schools</label>
    <label className="check"><input type="checkbox" checked={f.default_enabled} onChange={(e) => setF({ ...f, default_enabled: e.target.checked })} /> On at start</label>
    <div className="grid-2 tight"><Field label="Priority"><select value={f.default_priority} onChange={(e) => setF({ ...f, default_priority: e.target.value })}><option value="critical">Critical</option><option value="high">High</option><option value="informational">Information</option></select></Field>
      <Field label="Smallest confidence" hint="0.30 to 0.95"><input type="number" min={0.3} max={0.95} step={0.05} value={f.default_confidence} onChange={(e) => setF({ ...f, default_confidence: Number(e.target.value) })} /></Field>
      <Field label="Must last, seconds"><input type="number" min={0} max={3600} value={f.default_persist_seconds} onChange={(e) => setF({ ...f, default_persist_seconds: Number(e.target.value) })} /></Field>
      <Field label="Quiet time, seconds"><input type="number" min={0} max={86400} value={f.default_cooldown_seconds} onChange={(e) => setF({ ...f, default_cooldown_seconds: Number(e.target.value) })} /></Field></div></ActionDialog>
}
