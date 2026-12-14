import { Fragment, useEffect, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { formatDate, readableError, type AuditRow, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }
const MODULES = ['School Profile', 'Common Setup', 'Users & Passwords', 'Data & Storage', 'Plan & Subscription', 'School Design', 'Settings']
const PAGE = 100

const ACTION_LABEL: Record<string, string> = {
  'school_profile.updated': 'School profile updated', 'school_logo.changed': 'Logo changed', 'school_logo.removed': 'Logo removed',
  'people_id.updated': 'ID prefix updated', 'role_user.teacher_created': 'New teacher account created', 'role_user.staff_created': 'New staff account created',
  'role_user.created': 'New role user created', 'role_user.access_updated': 'User access modified', 'role_user.role_modified': 'User role modified',
  'role_user.status_changed': 'Account status changed', 'role_user.deleted': 'School access removed', 'role_user.updated': 'Role user updated',
  'role_permissions.updated': 'Role permissions updated', 'password.temporary_generated': 'Password reset initiated (temporary password)',
  'password.set_by_admin': 'Password set by Admin', 'password.reset_initiated': 'Password reset initiated (email link)', 'password.reset_failed': 'Password reset failed',
  'password.force_change_enabled': 'Password change required at next login', 'password.force_change_cleared': 'Forced password change cleared',
  'password.changed_by_user': 'Password changed by user', 'storage.upgrade_requested': 'Storage upgrade requested', 'storage.upgrade_approved': 'Storage upgraded',
  'storage.upgrade_rejected': 'Storage upgrade rejected', 'subscription.change_requested': 'Subscription change requested', 'subscription.change_approved': 'Subscription changed',
  'subscription.change_rejected': 'Subscription change rejected', 'subscription.request_cancelled': 'Subscription request cancelled',
  'registration_request.submitted': 'Registration number change request submitted', 'registration_request.withdrawn': 'Registration number request withdrawn',
  'registration_request.under_review': 'Registration number request under review', 'registration_request.approved': 'Registration number change approved',
  'registration_request.rejected': 'Registration number change rejected', 'school_design.modified': 'School Design settings modified',
  'data.backup_exported': 'Data backup downloaded', 'audit_log.exported': 'Audit log exported',
}
export const actionLabel = (action: string) => ACTION_LABEL[action] || action.replace(/[._]/g, ' ')

const csvCell = (value: unknown) => { const text = value === null || value === undefined ? '' : String(value); return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text }

export default function AuditLog({ schoolId, pushNotice }: Shared) {
  const [rows, setRows] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [module, setModule] = useState('')
  const [user, setUser] = useState('')
  const [users, setUsers] = useState<string[]>([])
  const [expanded, setExpanded] = useState<number | null>(null)

  const buildQuery = (limit: number, offset: number) => {
    let query = supabase.from('school_audit_logs').select('id,actor_email,action,module,entity_type,entity_id,details,result,request_token,created_at').eq('school_id', schoolId)
    if (from) query = query.gte('created_at', new Date(from + 'T00:00:00').toISOString())
    if (to) query = query.lte('created_at', new Date(to + 'T23:59:59.999').toISOString())
    if (module) query = query.eq('module', module)
    if (user) query = query.eq('actor_email', user)
    const q = appliedSearch.trim().replace(/[%,()]/g, ' ')
    if (q) query = query.or(`action.ilike.%${q}%,entity_id.ilike.%${q}%,request_token.ilike.%${q}%,actor_email.ilike.%${q}%`)
    return query.order('created_at', { ascending: false }).range(offset, offset + limit - 1)
  }

  const load = async (append = false) => {
    setLoading(true)
    const { data, error: queryError } = await buildQuery(PAGE + 1, append ? rows.length : 0)
    setLoading(false)
    if (queryError) { setError(readableError(queryError)); return }
    setError('')
    const page = (data || []) as AuditRow[]
    setHasMore(page.length > PAGE)
    setRows(current => append ? [...current, ...page.slice(0, PAGE)] : page.slice(0, PAGE))
  }
  useEffect(() => { void load() }, [schoolId, from, to, module, user, appliedSearch])
  useEffect(() => {
    supabase.from('school_audit_logs').select('actor_email').eq('school_id', schoolId).not('actor_email', 'is', null).order('created_at', { ascending: false }).limit(500)
      .then(({ data }) => setUsers(Array.from(new Set((data || []).map(r => r.actor_email as string)))))
  }, [schoolId])

  const exportCsv = async () => {
    const all: AuditRow[] = []
    for (let offset = 0; offset < 5000; offset += 1000) {
      const { data, error: queryError } = await buildQuery(1000, offset)
      if (queryError) { pushNotice({ tone: 'error', title: 'Export failed', body: readableError(queryError) }); return }
      all.push(...((data || []) as AuditRow[]))
      if (!data || data.length < 1000) break
    }
    const header = ['Date and time', 'User', 'Action', 'Module', 'Record reference', 'Result', 'Request token', 'Details']
    const lines = [header.join(','), ...all.map(r => [new Date(r.created_at).toLocaleString('en-IN'), r.actor_email || 'System', actionLabel(r.action), r.module || '', r.entity_id || '', r.result, r.request_token || '', JSON.stringify(r.details || {})].map(csvCell).join(','))]
    const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = `${schoolId}-audit-log-${new Date().toISOString().slice(0, 10)}.csv`; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
    await supabase.rpc('log_school_admin_event', { p_school_id: schoolId, p_action: 'audit_log.exported', p_module: 'Settings', p_entity_type: 'audit_log', p_entity_id: schoolId, p_details: { rows: all.length, module: module || null, from: from || null, to: to || null } })
    pushNotice({ tone: 'success', title: 'Audit log exported', body: `${all.length} record${all.length === 1 ? '' : 's'} exported.` })
  }

  return <section className="ax-card">
    <form className="ax-toolbar ax-audit-filters" onSubmit={event => { event.preventDefault(); setAppliedSearch(search) }}>
      <div className="ax-search"><Search size={15} /><input value={search} onChange={event => setSearch(event.target.value)} onBlur={() => setAppliedSearch(search)} placeholder="Search action, record or token" aria-label="Search audit log" /></div>
      <label>From<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
      <label>Module<select value={module} onChange={event => setModule(event.target.value)}><option value="">All modules</option>{MODULES.map(m => <option key={m}>{m}</option>)}</select></label>
      <label>User<select value={user} onChange={event => setUser(event.target.value)}><option value="">All users</option>{users.map(u => <option key={u}>{u}</option>)}</select></label>
      <button type="button" className="secondary-action" onClick={exportCsv}><Download size={15} /> Export</button>
    </form>
    <p className="ax-muted ax-small">Audit records are append-only. They cannot be edited or deleted, and never contain passwords or secrets.</p>
    {error ? <p className="ax-error-text">{error}</p> : rows.length === 0 && !loading ? <div className="ax-empty-state"><div><b>No audit events found</b><p>Administrative actions appear here as they happen.</p></div></div> :
      <div className="ax-table-wrap"><table className="ax-table ax-audit-table">
        <thead><tr><th>Date & time</th><th>User</th><th>Action</th><th>Module</th><th>Record</th><th>Result</th><th>Token</th></tr></thead>
        <tbody>{rows.map(row => <Fragment key={row.id}>
          <tr className="ax-clickable" onClick={() => setExpanded(expanded === row.id ? null : row.id)}>
            <td className="ax-nowrap">{formatDate(row.created_at, true)}</td>
            <td>{row.actor_email || 'System'}</td>
            <td>{actionLabel(row.action)}</td>
            <td>{row.module || '—'}</td>
            <td className="ax-mono">{row.entity_id || '—'}</td>
            <td><span className={'ax-status ax-status-' + row.result}>{row.result}</span></td>
            <td className="ax-mono">{row.request_token || '—'}</td>
          </tr>
          {expanded === row.id && <tr className="ax-detail-row"><td colSpan={7}><pre>{JSON.stringify(row.details || {}, null, 2)}</pre></td></tr>}
        </Fragment>)}</tbody>
      </table></div>}
    {loading && <p className="ax-muted">Loading…</p>}
    {hasMore && !loading && <button type="button" className="ax-link-button" onClick={() => load(true)}>Load more</button>}
  </section>
}
