import { useEffect, useMemo, useState } from 'react'
import { Archive, Database, Download, HardDrive, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { billingLabel, formatBytes, formatDate, formatInr, readableError, type PlanCatalog, type StoragePackage, type StorageUsageRow, type SubscriptionRequest, type Tenant } from './api'
import { useEntitlements } from '../subscription/entitlements'
import type { PushNotice } from './AdminSettings'
import type { SettingsSection } from './sections'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }

const CATEGORY_LABEL: Record<string, string> = {
  student_documents: 'Student Documents', staff_documents: 'Teacher & Staff Documents', logos_images: 'School Logos and Images',
  academic_files: 'Academic Files', exam_documents: 'Exam Documents', other: 'Other Uploaded Files',
}
const CATEGORY_ORDER = Object.keys(CATEGORY_LABEL)

// School-scoped tables included in the JSON backup (rows the Admin can read under RLS).
const BACKUP_TABLES = [
  'school_people', 'school_workspace_state', 'school_user_roles', 'school_teacher_class_assignments', 'school_academic_subjects',
  'school_academic_timetable', 'school_timetable_periods', 'school_timetable_rooms', 'school_exam_schedules', 'school_exam_marks',
  'school_exam_rooms', 'school_exam_seat_assignments', 'school_fee_structures', 'school_fee_payments', 'school_transport_routes',
  'school_transport_stops', 'school_transport_buses', 'school_transport_allotments', 'school_announcements', 'school_attendance_sessions',
  'school_attendance_marks', 'school_teacher_attendance', 'school_design_projects', 'school_people_id_sequences', 'school_role_access_templates',
]

export default function DataStorage({ schoolId, tenant, pushNotice, onNavigate }: Shared & { onNavigate: (section: SettingsSection) => void }) {
  const [usage, setUsage] = useState<StorageUsageRow[] | null>(null)
  const [usageError, setUsageError] = useState('')
  const [plan, setPlan] = useState<PlanCatalog | null>(null)
  const [packages, setPackages] = useState<StoragePackage[]>([])
  const [requests, setRequests] = useState<SubscriptionRequest[]>([])
  const [upgrade, setUpgrade] = useState<StoragePackage | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [backupBusy, setBackupBusy] = useState('')

  const load = async () => {
    const [usageResult, planResult, packageResult, requestResult] = await Promise.all([
      supabase.rpc('get_school_storage_usage', { p_school_id: schoolId }),
      tenant?.plan_code ? supabase.from('acadamix_plan_catalog').select('*').eq('plan_code', tenant.plan_code).maybeSingle() : Promise.resolve({ data: null, error: null }),
      supabase.from('acadamix_storage_packages').select('id,package_code,display_name,extra_bytes,price_inr,billing_period').order('sort_order'),
      supabase.from('school_subscription_requests').select('*').eq('school_id', schoolId).eq('request_type', 'storage_upgrade').order('created_at', { ascending: false }).limit(10),
    ])
    if (usageResult.error) setUsageError(readableError(usageResult.error))
    else { setUsageError(''); setUsage((usageResult.data || []) as StorageUsageRow[]) }
    setPlan((planResult.data || null) as PlanCatalog | null)
    setPackages((packageResult.data || []) as StoragePackage[])
    setRequests((requestResult.data || []) as SubscriptionRequest[])
  }
  useEffect(() => { void load() }, [schoolId, tenant?.plan_code])

  const used = useMemo(() => (usage || []).reduce((sum, row) => sum + Number(row.used_bytes), 0), [usage])
  const files = useMemo(() => (usage || []).reduce((sum, row) => sum + Number(row.file_count), 0), [usage])
  const planLimit = useEntitlements(schoolId)?.limits.storage_bytes
  const capacity = planLimit?.configured ? planLimit.value : plan?.storage_limit_bytes ? Number(plan.storage_limit_bytes) + Number(tenant?.storage_extra_bytes || 0) : null
  const pct = capacity ? Math.min(100, used / capacity * 100) : null
  const pending = requests.find(r => r.status === 'pending')

  useEffect(() => {
    if (pct !== null && pct >= 100) pushNotice({ tone: 'error', title: 'Storage limit reached', body: 'New uploads may fail until storage is upgraded.', sticky: true })
    else if (pct !== null && pct >= 90) pushNotice({ tone: 'warning', title: `Storage ${pct.toFixed(0)}% used`, body: 'Consider upgrading storage.', sticky: true })
  }, [pct])

  const submitUpgrade = async () => {
    if (!upgrade || !confirmed) return
    setBusy(true)
    const { data, error } = await supabase.rpc('request_subscription_change', { p_school_id: schoolId, p_request_type: 'storage_upgrade', p_storage_package_id: upgrade.id, p_plan_code: null, p_confirmed: true })
    setBusy(false)
    if (error) { pushNotice({ tone: 'error', title: 'Storage upgrade not requested', body: readableError(error) }); return }
    setUpgrade(null); setConfirmed(false); await load()
    pushNotice({ tone: 'success', title: 'Storage upgrade request submitted', body: `Request token ${(data as SubscriptionRequest).request_token}. Nothing is charged until Acadamix confirms billing.`, action: { label: 'View details', section: 'Audit Log' }, sticky: true })
  }

  const cancelRequest = async (request: SubscriptionRequest) => {
    const { error } = await supabase.rpc('cancel_subscription_request', { p_request_id: request.id })
    if (error) { pushNotice({ tone: 'error', title: 'Request not cancelled', body: readableError(error) }); return }
    await load(); pushNotice({ tone: 'info', title: `Request ${request.request_token} cancelled` })
  }

  const downloadBackup = async () => {
    setBackupBusy('Preparing backup…')
    try {
      const backup: Record<string, unknown> = { generated_at: new Date().toISOString(), school: tenant, note: 'Uploaded files (documents, logos) are listed in storage usage but not embedded in this file.' }
      const skipped: string[] = []
      for (const table of BACKUP_TABLES) {
        setBackupBusy(`Exporting ${table.replace(/^school_/, '').replace(/_/g, ' ')}…`)
        const rows: unknown[] = []
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from(table).select('*').eq('school_id', schoolId).range(from, from + 999)
          if (error) { skipped.push(table); break }
          rows.push(...(data || []))
          if (!data || data.length < 1000) break
        }
        backup[table] = rows
      }
      backup.skipped_tables = skipped
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = `${schoolId}-acadamix-backup-${new Date().toISOString().slice(0, 10)}.json`; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 2000)
      await supabase.rpc('log_school_admin_event', { p_school_id: schoolId, p_action: 'data.backup_exported', p_module: 'Data & Storage', p_entity_type: 'storage_backup', p_entity_id: schoolId, p_details: { tables: BACKUP_TABLES.length - skipped.length, skipped } })
      pushNotice({ tone: 'success', title: 'Backup downloaded', body: skipped.length ? `${skipped.length} table(s) could not be read and were skipped.` : 'All school records were exported.' })
    } catch (error) {
      pushNotice({ tone: 'error', title: 'Backup failed', body: readableError(error) })
    } finally { setBackupBusy('') }
  }

  return <div className="ax-stack">
    <section className="ax-card">
      <div className="ax-card-head"><div><h3>Storage usage</h3><p className="ax-muted">Measured from the files actually stored for this school.</p></div><button type="button" className="primary-action" disabled={!!pending} onClick={() => packages.length ? setUpgrade(packages[0]) : onNavigate('Subscription & Billing')}><HardDrive size={15} /> Upgrade storage</button></div>
      {usageError ? <p className="ax-error-text">{usageError}</p> : !usage ? <p className="ax-muted">Measuring storage…</p> : <>
        <div className="ax-stat-grid">
          <div className="ax-stat"><span>Total capacity</span><b>{capacity ? formatBytes(capacity) : 'Not configured'}</b>{!capacity && <small>{planLimit?.unlimited ? 'Unlimited in your plan' : 'Plan storage limit is not set yet'}</small>}</div>
          <div className="ax-stat"><span>Used</span><b>{formatBytes(used)}</b><small>{files} file{files === 1 ? '' : 's'}</small></div>
          <div className="ax-stat"><span>Available</span><b>{capacity ? formatBytes(Math.max(0, capacity - used)) : '—'}</b></div>
          <div className="ax-stat"><span>Usage</span><b>{pct !== null ? pct.toFixed(pct < 1 ? 2 : 1) + '%' : '—'}</b></div>
        </div>
        <div className="ax-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-label="Storage used">
          <i className={pct !== null && pct >= 90 ? 'danger' : pct !== null && pct >= 75 ? 'warning' : ''} style={{ width: (pct ?? 0) + '%' }} />
        </div>
        <table className="ax-table ax-category-table"><thead><tr><th>Category</th><th>Files</th><th>Used</th><th>Share of used</th></tr></thead><tbody>
          {CATEGORY_ORDER.map(key => { const row = usage.find(r => r.category === key); const bytes = Number(row?.used_bytes || 0); return <tr key={key}>
            <td>{CATEGORY_LABEL[key]}</td><td>{row?.file_count || 0}</td><td>{formatBytes(bytes)}</td>
            <td><div className="ax-mini-bar"><i style={{ width: (used ? bytes / used * 100 : 0) + '%' }} /></div></td>
          </tr> })}
        </tbody></table>
      </>}
    </section>

    <div className="ax-grid-2">
      <section className="ax-card">
        <h3>Storage packages</h3>
        {packages.length === 0 ? <p className="ax-muted">Storage add-ons are in Subscription & Billing.</p> :
          <div className="ax-package-list">{packages.map(pkg => <button type="button" key={pkg.id} className="ax-package" disabled={!!pending} onClick={() => { setUpgrade(pkg); setConfirmed(false) }}>
            <b>{pkg.display_name}</b><span>+{formatBytes(pkg.extra_bytes)}</span><small>{formatInr(pkg.price_inr)} · {billingLabel(pkg.billing_period)}</small>
          </button>)}</div>}
        {pending && <p className="ax-muted">Request {pending.request_token} is pending review.</p>}
        <button type="button" className="ax-link-button" onClick={() => onNavigate('Subscription & Billing')}>Open Subscription & Billing</button>
      </section>
      <section className="ax-card">
        <h3>Data backup</h3>
        <p className="ax-muted">Download a JSON copy of this school's records (people, academics, exams, fees, transport, attendance, design and settings). Passwords are never included.</p>
        <button type="button" className="secondary-action" disabled={!!backupBusy} onClick={downloadBackup}>{backupBusy ? <><Archive size={15} /> {backupBusy}</> : <><Download size={15} /> Download backup</>}</button>
        <p className="ax-muted ax-small"><Database size={12} /> Uploaded files are not included in the JSON. School data is never deleted automatically.</p>
      </section>
    </div>

    {requests.length > 0 && <section className="ax-card">
      <h3>Storage requests</h3>
      <table className="ax-table"><thead><tr><th>Token</th><th>Extra storage</th><th>Quoted price</th><th>Requested</th><th>Status</th><th /></tr></thead><tbody>
        {requests.map(r => <tr key={r.id}><td className="ax-mono">{r.request_token}</td><td>{formatBytes(r.extra_bytes)}</td><td>{formatInr(r.quoted_price_inr)} · {billingLabel(r.billing_period)}</td><td>{formatDate(r.created_at)}</td><td><span className={'ax-status ax-status-' + r.status}>{r.status}</span></td><td>{r.status === 'pending' && <button type="button" className="ax-link-button" onClick={() => cancelRequest(r)}>Cancel</button>}</td></tr>)}
      </tbody></table>
    </section>}

    {upgrade && <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-upgrade-title">
      <div className="ax-modal">
        <header><h3 id="ax-upgrade-title">Upgrade storage</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={() => setUpgrade(null)}><X size={16} /></button></header>
        <label>Package<select value={upgrade.id} onChange={event => setUpgrade(packages.find(p => p.id === event.target.value) || upgrade)}>{packages.map(p => <option key={p.id} value={p.id}>{p.display_name} · +{formatBytes(p.extra_bytes)}</option>)}</select></label>
        <table className="ax-table"><tbody>
          <tr><th>Current limit</th><td>{capacity ? formatBytes(capacity) : 'Not configured'}</td></tr>
          <tr><th>Additional capacity</th><td>+{formatBytes(upgrade.extra_bytes)}</td></tr>
          <tr><th>Projected limit</th><td><b>{capacity ? formatBytes(capacity + upgrade.extra_bytes) : formatBytes(upgrade.extra_bytes) + ' added'}</b></td></tr>
          <tr><th>Additional cost</th><td>{formatInr(upgrade.price_inr)}</td></tr>
          <tr><th>Billing period</th><td>{billingLabel(upgrade.billing_period)}</td></tr>
        </tbody></table>
        <label className="ax-check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I confirm this storage upgrade request for {tenant?.school_name}. Billing starts only after Acadamix confirms it.</label>
        <footer><button type="button" className="secondary-action" onClick={() => setUpgrade(null)}>Cancel</button><button type="button" className="primary-action" disabled={!confirmed || busy} onClick={submitUpgrade}>{busy ? 'Submitting…' : 'Confirm upgrade request'}</button></footer>
      </div>
    </div>}
  </div>
}
