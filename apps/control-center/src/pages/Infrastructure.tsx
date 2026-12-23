import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Eye, RefreshCw } from 'lucide-react'
import { useApi } from '../lib/useApi'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { fmtAgo, fmtBytes, fmtDate, fmtNum, fmtUsd, todayIST, title } from '../lib/format'
import { ActionDialog, Badge, Card, DataTable, DateRange, Empty, ErrorState, KV, Kpi, Loading, Meter, Modal, Note, PageHeader, Tabs } from '../components/ui'
import { BarList, Chart } from '../components/Chart'

export function DatabasePage() {
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('database.overview')
  const [tab, setTab] = useState('tables')
  const [backups, setBackups] = useState<any>(null)
  const [preview, setPreview] = useState<{ table: string; data?: any; offset: number } | null>(null)
  const [ask, setAsk] = useState<string | null>(null)
  return (
    <>
      <PageHeader title="Database" description="Health and structure of the shared Supabase Postgres database. Read-only: no SQL can be run from here."
        actions={<button className="icon-btn" onClick={reload} aria-label="Refresh"><RefreshCw size={16} /></button>} />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <div className="kpis">
          <Kpi label="Database size" value={fmtBytes(d.database.size_bytes)} hint={`Postgres ${d.database.version}`} />
          <Kpi label="Connections" value={fmtNum(Object.values(d.connections as Record<string, number>).reduce((a, b) => a + b, 0))} hint={`max ${d.database.max_connections} · ${Object.entries(d.connections).map(([k, v]) => `${v} ${k}`).join(', ')}`} />
          <Kpi label="Cache hit ratio" value={d.cache_hit_ratio === null ? '—' : `${d.cache_hit_ratio}%`} tone={d.cache_hit_ratio !== null && d.cache_hit_ratio < 95 ? 'warn' : 'good'} />
          <Kpi label="Transactions" value={fmtNum(d.committed)} hint={`${fmtNum(d.rolled_back)} rolled back`} />
          <Kpi label="Deadlocks" value={fmtNum(d.deadlocks)} tone={d.deadlocks ? 'warn' : undefined} />
          <Kpi label="Long-running queries" value={fmtNum(d.long_running.length)} tone={d.long_running.length ? 'warn' : 'good'} />
          <Kpi label="Up since" value={fmtDate(d.database.uptime_since)} hint={`checked ${fmtAgo(d.database.checked_at)}`} />
          <Kpi label="Migrations" value={fmtNum(d.migrations.length)} hint={d.migrations[0] ? `latest ${d.migrations[0].name}` : ''} />
        </div>
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'tables', label: 'Tables' }, { id: 'queries', label: 'Query performance' }, { id: 'migrations', label: 'Migrations' }, { id: 'jobs', label: 'Scheduled jobs' }, { id: 'backups', label: 'Backups' }]} />
        {tab === 'tables' && <Card>
          <DataTable rows={d.tables} searchKeys={['table', 'schema']} exportName="tables" pageSize={40} columns={[
            { key: 'table', label: 'Table', render: (r) => <span><small className="muted">{r.schema}.</small>{r.table}</span> },
            { key: 'rows', label: 'Rows (est.)', align: 'right', render: (r) => fmtNum(r.rows) }, { key: 'size_bytes', label: 'Size', align: 'right', render: (r) => fmtBytes(r.size_bytes) },
            { key: 'rls', label: 'RLS', render: (r) => <Badge value={r.rls ? 'ok' : 'failed'} label={r.rls ? `on · ${r.policies} policies` : 'off'} /> },
            { key: 'dead_rows', label: 'Dead rows', align: 'right', render: (r) => fmtNum(r.dead_rows) },
            { key: 'last_autovacuum', label: 'Last vacuum', render: (r) => fmtAgo(r.last_autovacuum) },
            { key: 'x', label: '', render: (r) => r.schema === 'public' && can('database.explore') ? <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setAsk(r.table) }}><Eye size={13} />Rows</button> : null },
          ]} />
          {!can('database.explore') && <Note>Row preview needs the database.explore permission (Technical Administrator or Super Owner).</Note>}
        </Card>}
        {tab === 'queries' && <Card title="Most expensive statements" subtitle="From pg_stat_statements; literals are normalised.">
          {d.long_running.length > 0 && <Note tone="warn">{d.long_running.length} queries have been running for over 30 seconds.</Note>}
          <DataTable rows={d.statements.filter((s: any) => !s.error)} columns={[{ key: 'query', label: 'Statement', render: (r) => <code className="code-sm">{r.query}</code> }, { key: 'calls', label: 'Calls', align: 'right', render: (r) => fmtNum(r.calls) }, { key: 'mean_ms', label: 'Mean ms', align: 'right' }, { key: 'total_ms', label: 'Total ms', align: 'right', render: (r) => fmtNum(r.total_ms) }]} empty={d.statements[0]?.error ?? 'No statements recorded.'} />
        </Card>}
        {tab === 'migrations' && <Card title="Applied migrations"><DataTable rows={d.migrations} searchKeys={['name', 'version']} columns={[{ key: 'version', label: 'Version' }, { key: 'name', label: 'Name' }]} /></Card>}
        {tab === 'jobs' && <Card title="pg_cron jobs"><DataTable rows={d.cron_jobs} columns={[{ key: 'job', label: 'Job' }, { key: 'schedule', label: 'Schedule', render: (r) => <code>{r.schedule}</code> }, { key: 'active', label: 'Active', render: (r) => (r.active ? 'Yes' : 'No') },
          { key: 'last', label: 'Last run', render: (r) => r.last_run ? <span><Badge value={r.last_run.status === 'succeeded' ? 'ok' : r.last_run.status} /> <small className="muted">{fmtAgo(r.last_run.start)}</small></span> : '—' }, { key: 'failures_24h', label: 'Failures 24h', align: 'right' }]} /></Card>}
        {tab === 'backups' && <Card title="Backups">
          <Note>{d.backups.detail}</Note>
          {backups ? (backups.available ? <DataTable rows={backups.backups ?? []} columns={[{ key: 'inserted_at', label: 'Taken', render: (r) => fmtDate(r.inserted_at, true) }, { key: 'status', label: 'Status', render: (r) => <Badge value={String(r.status).toLowerCase() === 'completed' ? 'ok' : r.status} /> }, { key: 'is_physical_backup', label: 'Physical', render: (r) => (r.is_physical_backup ? 'Yes' : 'No') }]} />
            : <Note tone="warn">Backup status unavailable: {backups.missing ? `add the ${backups.missing} secret to the platform-admin function` : backups.error}.</Note>)
            : <button className="btn" onClick={async () => setBackups(await api('database.backups'))}>Check backups</button>}
        </Card>}
      </>}
      {ask && <ActionDialog title={`Preview rows of ${ask}`} confirmLabel="Open preview" onClose={() => setAsk(null)} description="Read-only. Personal and secret columns are masked. Your reason is recorded in the audit trail."
        onConfirm={async (reason) => { const data = await api('database.preview', { p_table: ask, p_limit: 25, p_offset: 0, p_reason: reason }); setPreview({ table: ask, data, offset: 0 }) }} />}
      {preview?.data && <Modal title={`${preview.table} (rows ${preview.offset + 1}-${preview.offset + preview.data.rows.length} of ~${fmtNum(preview.data.total_estimate)})`} wide onClose={() => setPreview(null)}>
        <div className="table-scroll"><table className="table"><thead><tr>{preview.data.columns.map((c: any) => <th key={c.name}>{c.name}{c.masked && <small className="muted"> (masked)</small>}</th>)}</tr></thead>
          <tbody>{preview.data.rows.map((r: any, i: number) => <tr key={i}>{preview.data.columns.map((c: any) => <td key={c.name}><code className="code-sm">{r[c.name] === null ? 'null' : typeof r[c.name] === 'object' ? JSON.stringify(r[c.name]) : String(r[c.name])}</code></td>)}</tr>)}</tbody></table></div>
      </Modal>}
    </>
  )
}

export function StoragePage() {
  const { can } = useAuth()
  const { data: d, error, loading, reload } = useApi<any>('storage.overview')
  const [dialog, setDialog] = useState<null | { kind: 'extra'; school: any } | { kind: 'package'; pkg: any }>(null)
  const [form, setForm] = useState<Record<string, any>>({})
  return (
    <>
      <PageHeader title="Storage" description="Supabase Storage usage measured from stored object metadata." />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <div className="kpis">
          <Kpi label="Total used" value={fmtBytes(d.total.bytes)} hint={`${fmtNum(d.total.files)} files`} />
          <Kpi label="Buckets" value={fmtNum(d.buckets.length)} />
          <Kpi label="Not linked to a school" value={fmtBytes(d.unattributed.bytes)} hint={`${fmtNum(d.unattributed.files)} files`} />
          <Kpi label="Storage packages" value={fmtNum(d.packages.length)} hint={d.packages.length ? '' : 'None configured'} />
        </div>
        <div className="grid-2">
          <Card title="By bucket"><BarList items={d.buckets.map((b: any) => ({ label: `${b.bucket}${b.public ? ' (public)' : ''}`, value: b.bytes, hint: `${b.files} files` }))} format={fmtBytes} /></Card>
          <Card title="Uploads (last 90 days)"><Chart kind="bar" data={d.uploads_by_day} x="day" series={[{ key: 'bytes', label: 'Uploaded' }]} format={fmtBytes} emptyLabel="No uploads in the last 90 days." /></Card>
        </div>
        <Card title="Usage by school">
          <DataTable rows={d.schools} searchKeys={['school_name', 'school_id']} exportName="storage-by-school" columns={[
            { key: 'school_name', label: 'School', render: (r) => <Link to={`/p/acadamix/schools/${r.school_id}`}>{r.school_name}</Link> }, { key: 'plan_code', label: 'Plan' },
            { key: 'bytes', label: 'Used', align: 'right', render: (r) => fmtBytes(r.bytes) }, { key: 'files', label: 'Files', align: 'right', render: (r) => fmtNum(r.files) },
            { key: 'limit_bytes', label: 'Limit', render: (r) => r.limit_bytes ? `${fmtBytes(r.limit_bytes)} (${r.limit_source})` : <span className="muted">Not configured</span> },
            { key: 'meter', label: 'Used %', render: (r) => <Meter value={r.bytes} max={r.limit_bytes} /> },
            { key: 'extra_bytes', label: 'Extra granted', align: 'right', render: (r) => fmtBytes(r.extra_bytes) },
            { key: 'x', label: '', render: (r) => can('storage.manage') && <button className="btn btn-sm" onClick={() => { setForm({ gb: Number(r.extra_bytes) / 1073741824 }); setDialog({ kind: 'extra', school: r }) }}>Extra storage</button> },
          ]} />
        </Card>
        <div className="grid-2">
          <Card title="Largest files" subtitle="Metadata only; files are never opened here."><DataTable rows={d.large_files} pageSize={10} columns={[{ key: 'name', label: 'Object', render: (r) => <span className="truncate" title={r.name}><small className="muted">{r.bucket}/</small>{r.name}</span> }, { key: 'bytes', label: 'Size', align: 'right', render: (r) => fmtBytes(r.bytes) }, { key: 'mimetype', label: 'Type' }, { key: 'created_at', label: 'Uploaded', render: (r) => fmtDate(r.created_at) }, { key: 'last_accessed_at', label: 'Last access', render: (r) => fmtAgo(r.last_accessed_at) }]} /></Card>
          <Card title="By file type"><BarList items={d.by_mimetype.map((m: any) => ({ label: m.type, value: m.bytes, hint: `${m.files} files` }))} format={fmtBytes} /></Card>
        </div>
        <Card title="Storage extension packages" actions={can('storage.manage') && <button className="btn btn-sm" onClick={() => { setForm({ package_code: '', display_name: '', gb: 10, price_inr: '', billing_period: 'yearly', is_active: true }); setDialog({ kind: 'package', pkg: null }) }}>Add package</button>}>
          {d.packages.length ? <DataTable rows={d.packages} columns={[{ key: 'package_code', label: 'Code' }, { key: 'display_name', label: 'Name' }, { key: 'extra_bytes', label: 'Adds', render: (r) => fmtBytes(r.extra_bytes) }, { key: 'price_inr', label: 'Price', render: (r) => (r.price_inr === null ? '—' : `₹${r.price_inr}`) }, { key: 'billing_period', label: 'Period' }, { key: 'is_active', label: 'Active', render: (r) => (r.is_active ? 'Yes' : 'No') },
            { key: 'x', label: '', render: (r) => can('storage.manage') && <button className="btn btn-sm" onClick={() => { setForm({ ...r, gb: Number(r.extra_bytes) / 1073741824 }); setDialog({ kind: 'package', pkg: r }) }}>Edit</button> }]} />
            : <Empty title="No packages configured">Schools see "not published" for storage upgrades until a package exists.</Empty>}
        </Card>
        {d.notes.map((n: string) => <Note key={n}>{n}</Note>)}
      </>}
      {dialog?.kind === 'extra' && <ActionDialog title={`Extra storage for ${dialog.school.school_name}`} confirmLabel="Save" onClose={() => setDialog(null)}
        onConfirm={async (reason) => { await api('storage.action', { p_action: 'set_extra', p_params: { school_id: dialog.school.school_id, extra_bytes: Math.round(Number(form.gb) * 1073741824) }, p_reason: reason }); reload() }}
        description="Extra storage is added on top of the plan limit.">
        <label className="field"><span>Extra storage (GB)</span><input type="number" min={0} step="0.5" value={form.gb} onChange={(e) => setForm({ ...form, gb: e.target.value })} /></label></ActionDialog>}
      {dialog?.kind === 'package' && <ActionDialog title={dialog.pkg ? `Edit ${dialog.pkg.package_code}` : 'New storage package'} confirmLabel="Save package" onClose={() => setDialog(null)}
        onConfirm={async (reason) => { await api('storage.action', { p_action: 'upsert_package', p_params: { package_code: form.package_code, display_name: form.display_name, extra_bytes: Math.round(Number(form.gb) * 1073741824), price_inr: form.price_inr === '' ? null : Number(form.price_inr), billing_period: form.billing_period, is_active: form.is_active }, p_reason: reason }); reload() }}>
        <div className="grid-2 tight">
          <label className="field"><span>Code</span><input disabled={!!dialog.pkg} value={form.package_code} onChange={(e) => setForm({ ...form, package_code: e.target.value.toUpperCase() })} placeholder="STORAGE_10GB" /></label>
          <label className="field"><span>Name</span><input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></label>
          <label className="field"><span>Adds (GB)</span><input type="number" min={1} value={form.gb} onChange={(e) => setForm({ ...form, gb: e.target.value })} /></label>
          <label className="field"><span>Price (₹)</span><input type="number" min={0} value={form.price_inr ?? ''} onChange={(e) => setForm({ ...form, price_inr: e.target.value })} /></label>
          <label className="field"><span>Billing period</span><select value={form.billing_period} onChange={(e) => setForm({ ...form, billing_period: e.target.value })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="half_yearly">Half-yearly</option><option value="yearly">Yearly</option><option value="one_time">One time</option></select></label>
          <label className="field check"><input type="checkbox" checked={!!form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /><span>Active (offered to schools)</span></label>
        </div></ActionDialog>}
    </>
  )
}

export function AiPage() {
  const { can } = useAuth()
  const [range, setRange] = useState({ from: todayIST(-29), to: todayIST() })
  const { data: d, error, loading, reload } = useApi<any>('ai.overview', { p_from: range.from, p_to: range.to })
  const [tab, setTab] = useState('usage')
  const [filters, setFilters] = useState({ school: '', status: '', model: '', page: 0 })
  const logs = useApi<any>(tab === 'logs' ? 'ai.logs' : null, { p_school_id: filters.school || null, p_status: filters.status || null, p_model: filters.model || null, p_page: filters.page })
  const [dlg, setDlg] = useState<null | { kind: string; target?: any }>(null)
  const [form, setForm] = useState<Record<string, any>>({})
  const [conv, setConv] = useState<any>(null)
  const save = (kind: string, params: Record<string, unknown>) => async (reason: string) => { await api('ai.update', { p_kind: kind, p_params: params, p_reason: reason }); reload() }
  return (
    <>
      <PageHeader title="AI & Agents" description="Acadamix AI usage, recorded per request by the acadamix-ai Edge Function. Prompts are not stored in usage logs."
        actions={<DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />} />
      <ErrorState error={error} retry={reload} />
      {loading && !d ? <Loading /> : d && <>
        <div className="kpis">
          <Kpi label="Requests" value={fmtNum(d.totals.requests)} hint={`${fmtNum(d.totals.failed)} failed`} tone={d.totals.failed ? 'warn' : undefined} />
          <Kpi label="Input tokens" value={fmtNum(d.totals.input_tokens)} /><Kpi label="Output tokens" value={fmtNum(d.totals.output_tokens)} />
          <Kpi label="Estimated cost" value={fmtUsd(d.totals.cost_usd)} hint="From model price settings" />
          <Kpi label="Avg latency" value={d.totals.avg_latency_ms === null ? '—' : `${fmtNum(d.totals.avg_latency_ms)} ms`} hint={d.totals.p95_latency_ms ? `p95 ${fmtNum(Math.round(d.totals.p95_latency_ms))} ms` : ''} />
          <Kpi label="AI service" value={d.settings?.service_enabled ? 'On' : 'Off'} tone={d.settings?.service_enabled ? 'good' : 'bad'} />
        </div>
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'usage', label: 'Usage' }, { id: 'logs', label: 'Request log' }, { id: 'config', label: 'Configuration' }, { id: 'schools', label: 'School limits' }]} />
        {tab === 'usage' && <div className="grid-2">
          <Card title="Daily requests"><Chart data={d.by_day} x="day" series={[{ key: 'requests', label: 'Requests' }, { key: 'failed', label: 'Failed' }]} /></Card>
          <Card title="Daily tokens"><Chart kind="bar" data={d.by_day} x="day" series={[{ key: 'tokens', label: 'Tokens' }]} /></Card>
          <Card title="By school"><BarList items={d.by_school.map((s: any) => ({ label: s.school_name ?? s.school_id, value: s.requests, hint: `${fmtNum(s.tokens)} tokens · ${s.failed} failed` }))} empty="No AI requests in this range." /></Card>
          <Card title="By model"><DataTable rows={d.by_model} columns={[{ key: 'model', label: 'Model', render: (r) => <span>{r.model}<small className="muted"> {r.provider}</small></span> }, { key: 'requests', label: 'Requests', align: 'right' }, { key: 'failed', label: 'Failed', align: 'right' }, { key: 'tokens', label: 'Tokens', align: 'right', render: (r) => fmtNum(r.tokens) }, { key: 'avg_latency_ms', label: 'Avg ms', align: 'right' }, { key: 'cost_usd', label: 'Cost', align: 'right', render: (r) => fmtUsd(r.cost_usd) }]} /></Card>
          <Card title="Monthly usage"><DataTable rows={d.by_month} columns={[{ key: 'month', label: 'Month' }, { key: 'requests', label: 'Requests', align: 'right' }, { key: 'tokens', label: 'Tokens', align: 'right', render: (r) => fmtNum(r.tokens) }, { key: 'cost_usd', label: 'Cost', align: 'right', render: (r) => fmtUsd(r.cost_usd) }]} /></Card>
          <Card title="Errors"><DataTable rows={d.errors} columns={[{ key: 'error_code', label: 'Error' }, { key: 'count', label: 'Count', align: 'right' }, { key: 'last', label: 'Last', render: (r) => fmtAgo(r.last) }]} empty="No failed requests in this range." /></Card>
        </div>}
        {tab === 'logs' && <Card title="AI request log">
          <div className="table-toolbar">
            <select value={filters.school} onChange={(e) => setFilters({ ...filters, school: e.target.value, page: 0 })}><option value="">All schools</option>{d.by_school.map((s: any) => <option key={s.school_id} value={s.school_id}>{s.school_name ?? s.school_id}</option>)}</select>
            <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value, page: 0 })}><option value="">All statuses</option><option value="success">Success</option><option value="error">Error</option></select>
            <select value={filters.model} onChange={(e) => setFilters({ ...filters, model: e.target.value, page: 0 })}><option value="">All models</option>{d.by_model.map((m: any) => <option key={m.model} value={m.model}>{m.model}</option>)}</select>
          </div>
          {logs.loading && !logs.data ? <Loading /> : logs.data && <>
            <DataTable rows={logs.data.rows} pageSize={50} exportName="ai-requests" columns={[
              { key: 'id', label: 'Request ID' }, { key: 'school_id', label: 'School ID' }, { key: 'at', label: 'Time', render: (r) => fmtDate(r.at, true) }, { key: 'model', label: 'Model' }, { key: 'kind', label: 'Type' },
              { key: 'tokens', label: 'Tokens (in/out)', render: (r) => `${fmtNum(r.input_tokens)} / ${fmtNum(r.output_tokens)}` }, { key: 'latency_ms', label: 'Duration', align: 'right', render: (r) => (r.latency_ms === null ? '—' : `${fmtNum(r.latency_ms)} ms`) },
              { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'error_code', label: 'Error' },
              { key: 'x', label: '', render: (r) => can('ai.prompts') && r.conversation_id ? <button className="btn btn-sm" onClick={() => setDlg({ kind: 'conversation', target: r })}>Conversation</button> : null }]} />
            <div className="pager"><span className="muted small">{logs.data.total} requests</span><button className="btn btn-sm" disabled={filters.page === 0} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Previous</button><button className="btn btn-sm" disabled={(filters.page + 1) * 50 >= logs.data.total} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next</button></div>
          </>}
        </Card>}
        {tab === 'config' && <div className="grid-2">
          <Card title="AI service" actions={can('ai.manage') && <button className="btn btn-sm" onClick={() => { setForm({ ...d.settings }); setDlg({ kind: 'settings' }) }}>Edit</button>}>
            {d.settings ? <KV items={[['Service', d.settings.service_enabled ? 'Enabled' : 'Disabled for all schools'], ['Max output tokens', fmtNum(d.settings.max_output_tokens)], ['Default daily requests / school', fmtNum(d.settings.default_daily_request_limit)], ['Default monthly tokens / school', fmtNum(d.settings.default_monthly_token_limit)], ['Per-user requests / minute', fmtNum(d.settings.per_user_minute_limit)], ['Usage alert at', `${d.settings.usage_alert_percent}%`]]} /> : <Empty title="AI platform settings not found" />}
          </Card>
          <Card title="API health" subtitle="Reported by the acadamix-ai function">{d.health.length ? <ul className="list">{d.health.map((h: any) => <li key={h.component}><span>{title(h.component)} <small className="muted">{h.detail}</small></span><span className="row-gap"><small className="muted">{fmtAgo(h.checked_at)}</small><Badge value={h.status} /></span></li>)}</ul> : <Empty title="No health reports yet" />}</Card>
          <Card title="Models" className="span-2"><DataTable rows={d.models} columns={[{ key: 'purpose', label: 'Purpose' }, { key: 'provider', label: 'Provider' }, { key: 'model_id', label: 'Model' }, { key: 'priority', label: 'Priority', align: 'right' }, { key: 'is_enabled', label: 'Enabled', render: (r) => <Badge value={r.is_enabled ? 'active' : 'disabled'} /> },
            { key: 'data_terms', label: 'Data terms', render: (r) => r.data_terms === 'no_training' ? 'No training' : 'May train' }, { key: 'cost', label: 'Cost / MTok (in/out)', render: (r) => `${r.input_cost_per_mtok ?? '—'} / ${r.output_cost_per_mtok ?? '—'}` },
            { key: 'x', label: '', render: (r) => can('ai.manage') && <button className="btn btn-sm" onClick={() => { setForm({ ...r }); setDlg({ kind: 'model', target: r }) }}>Edit</button> }]} />
            <Note>A model is used only when its provider key is set as an Edge Function secret (GEMINI_API_KEY, ANTHROPIC_API_KEY). Keys are never shown here.</Note></Card>
        </div>}
        {tab === 'schools' && <Card title="Per-school AI status and limits"><DataTable rows={d.schools} columns={[{ key: 'school_name', label: 'School', render: (r) => <Link to={`/p/acadamix/schools/${r.school_id}`}>{r.school_name}</Link> }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'daily_request_limit', label: 'Daily requests', align: 'right', render: (r) => fmtNum(r.daily_request_limit) }, { key: 'monthly_token_limit', label: 'Monthly tokens', align: 'right', render: (r) => fmtNum(r.monthly_token_limit) }, { key: 'suspended_reason', label: 'Note' },
          { key: 'x', label: '', render: (r) => can('ai.manage') && <button className="btn btn-sm" onClick={() => { setForm({ ...r }); setDlg({ kind: 'school', target: r }) }}>Edit</button> }]} empty="No school has AI settings yet." /></Card>}
        {d.notes.map((n: string) => <Note key={n}>{n}</Note>)}
      </>}
      {dlg?.kind === 'settings' && <ActionDialog title="AI service settings" confirmLabel="Save" onClose={() => setDlg(null)} onConfirm={save('settings', { service_enabled: !!form.service_enabled, max_output_tokens: Number(form.max_output_tokens), default_daily_request_limit: Number(form.default_daily_request_limit), default_monthly_token_limit: Number(form.default_monthly_token_limit), per_user_minute_limit: Number(form.per_user_minute_limit), usage_alert_percent: Number(form.usage_alert_percent) })}>
        <label className="field check"><input type="checkbox" checked={!!form.service_enabled} onChange={(e) => setForm({ ...form, service_enabled: e.target.checked })} /><span>AI service enabled for all schools</span></label>
        <div className="grid-2 tight">{[['max_output_tokens', 'Max output tokens'], ['default_daily_request_limit', 'Default daily requests'], ['default_monthly_token_limit', 'Default monthly tokens'], ['per_user_minute_limit', 'Per-user / minute'], ['usage_alert_percent', 'Usage alert %']].map(([k, l]) => <label key={k} className="field"><span>{l}</span><input type="number" value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>)}</div>
      </ActionDialog>}
      {dlg?.kind === 'model' && <ActionDialog title={`Model ${dlg.target.model_id}`} confirmLabel="Save" onClose={() => setDlg(null)} onConfirm={save('model', { id: dlg.target.id, is_enabled: !!form.is_enabled, priority: Number(form.priority), input_cost_per_mtok: form.input_cost_per_mtok === '' ? null : Number(form.input_cost_per_mtok), output_cost_per_mtok: form.output_cost_per_mtok === '' ? null : Number(form.output_cost_per_mtok), data_terms: form.data_terms })}>
        <label className="field check"><input type="checkbox" checked={!!form.is_enabled} onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })} /><span>Enabled</span></label>
        <label className="field"><span>Provider's data terms</span><select value={form.data_terms ?? 'may_train'} onChange={(e) => setForm({ ...form, data_terms: e.target.value })}><option value="may_train">May train on or review what is sent (free tiers)</option><option value="no_training">No training on what is sent (paid terms, checked)</option></select></label>
        <Note>Personal data is replaced before every request in both cases. Scanned documents go only to models with "No training". Choose it only after checking that billing is on and which terms apply.</Note>
        <div className="grid-3">{[['priority', 'Priority (lower first)'], ['input_cost_per_mtok', 'Input $ / MTok'], ['output_cost_per_mtok', 'Output $ / MTok']].map(([k, l]) => <label key={k} className="field"><span>{l}</span><input type="number" step="any" value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>)}</div>
      </ActionDialog>}
      {dlg?.kind === 'school' && <ActionDialog title={`AI for ${dlg.target.school_name}`} confirmLabel="Save" onClose={() => setDlg(null)} onConfirm={save('school', { school_id: dlg.target.school_id, status: form.status, daily_request_limit: Number(form.daily_request_limit), monthly_token_limit: Number(form.monthly_token_limit) })}>
        <div className="grid-3"><label className="field"><span>Status</span><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="paused">Paused</option><option value="suspended">Suspended by RADX</option></select></label>
          <label className="field"><span>Daily requests</span><input type="number" value={form.daily_request_limit ?? ''} onChange={(e) => setForm({ ...form, daily_request_limit: e.target.value })} /></label>
          <label className="field"><span>Monthly tokens</span><input type="number" value={form.monthly_token_limit ?? ''} onChange={(e) => setForm({ ...form, monthly_token_limit: e.target.value })} /></label></div>
      </ActionDialog>}
      {dlg?.kind === 'conversation' && <ActionDialog title="Open AI conversation" confirmLabel="Open (redacted)" onClose={() => setDlg(null)} description="Messages are shown with emails and phone numbers redacted. This access is audited."
        onConfirm={async (reason) => setConv(await api('ai.conversation', { p_conversation_id: dlg.target.conversation_id, p_reason: reason }))} />}
      {conv && <Modal title={`Conversation · ${conv.school_id}`} wide onClose={() => setConv(null)}><div className="convo">{conv.messages.map((m: any, i: number) => <div key={i} className={`msg msg-${m.role}`}><small className="muted">{m.role} · {fmtDate(m.at, true)}</small><p>{m.text}</p></div>)}</div></Modal>}
    </>
  )
}
