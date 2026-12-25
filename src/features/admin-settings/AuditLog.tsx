import { Fragment, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { formatDate, readableError, type AuditRow, type Tenant } from './api'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import type { PushNotice } from './AdminSettings'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }
const MODULES = ['School Profile', 'Common Setup', 'Users & Passwords', 'Data & Storage', 'Plan & Subscription', 'School Design', 'Hostel', 'Settings']
const PAGE = 100, LIMIT = 5000

const ACTION_LABEL: Record<string, string> = {
  'bus_device.code_created': 'Bus device activation QR made', 'bus_device.activated': 'Bus device activated', 'bus_device.replaced': 'Bus device replaced', 'bus_device.revoked': 'Bus device revoked',
  'parent_access.codes_created': 'Parent activation codes made', 'parent_access.activated': 'Parent access activated', 'parent_access.revoked': 'Parent access revoked', 'parent_access.locked': 'Parent access locked after wrong tries',
  'parent_access.password_changed': 'Password changed by parent', 'parent_access.qr_changed': 'School QR for parents changed', 'transport.settings_changed': 'Bus tracking rules changed', 'transport.timetable_changed': 'Planned bus trips changed',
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
  'hostel.settings_changed': 'Hostel settings changed', 'hostel.building_created': 'Hostel building added', 'hostel.building_changed': 'Hostel building changed', 'hostel.building_deleted': 'Hostel building deleted', 'hostel.room_created': 'Hostel rooms added', 'hostel.room_changed': 'Hostel room changed', 'hostel.room_deleted': 'Hostel room deleted', 'hostel.allocated': 'Hostel bed allocated', 'hostel.transferred': 'Hostel bed transfer', 'hostel.vacated': 'Student left the hostel', 'hostel.attendance_saved': 'Hostel attendance saved', 'hostel.visitor_registered': 'Hostel visitor registered', 'hostel.visitor_approved': 'Hostel visitor approved', 'hostel.visitor_rejected': 'Hostel visitor refused', 'hostel.visitor_entry': 'Hostel visitor entered', 'hostel.visitor_exit': 'Hostel visitor left', 'hostel.leave_requested': 'Hostel leave requested', 'hostel.leave_reviewed': 'Hostel leave reviewed', 'hostel.leave_approved': 'Hostel leave approved', 'hostel.leave_rejected': 'Hostel leave rejected', 'hostel.leave_cancelled': 'Hostel leave cancelled', 'hostel.leave_departed': 'Student went out on leave', 'hostel.leave_returned': 'Student came back from leave', 'hostel.staff_changed': 'Hostel staff changed', 'hostel.fee_plan_saved': 'Hostel fee saved', 'hostel.fees_raised': 'Hostel fee charged', 'hostel.charge_added': 'Hostel charge added', 'hostel.charge_cancelled': 'Hostel charge cancelled', 'hostel.concession_given': 'Hostel concession given', 'hostel.concession_ended': 'Hostel concession ended',
  'data.backup_exported': 'Data backup downloaded', 'audit_log.exported': 'Audit log exported',
}
export const actionLabel = (action: string) => ACTION_LABEL[action] || action.replace(/[._]/g, ' ')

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

  const buildQuery = (limit: number, offset: number, everything = false) => {
    let query = supabase.from('school_audit_logs').select('id,actor_email,action,module,entity_type,entity_id,details,result,request_token,created_at').eq('school_id', schoolId)
    if (everything) return query.order('created_at', { ascending: false }).order('id').range(offset, offset + limit - 1)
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

  useEffect(() => { const wait = window.setTimeout(() => setAppliedSearch(search), 350); return () => window.clearTimeout(wait) }, [search])
  const fields: FilterField[] = [
    { key: 'search', label: 'Action, record or token', type: 'search', value: search, onChange: setSearch, placeholder: 'Search' },
    { key: 'from', label: 'From', type: 'date', value: from, onChange: setFrom },
    { key: 'to', label: 'To', type: 'date', value: to, onChange: setTo },
    { key: 'module', label: 'Module', value: module, onChange: setModule, options: [{ value: '', label: 'All modules' }, ...MODULES] },
    { key: 'user', label: 'User', value: user, onChange: setUser, options: [{ value: '', label: 'All users' }, ...users] },
  ]
  const build = async (scope: 'filtered' | 'all') => {
    const all: AuditRow[] = []
    for (let offset = 0; offset < LIMIT; offset += 1000) {
      const { data, error: queryError } = await buildQuery(1000, offset, scope === 'all')
      if (queryError) throw new Error(readableError(queryError))
      all.push(...((data || []) as AuditRow[]))
      if (!data || data.length < 1000) break
    }
    if (!all.length) return 'There are no audit records for this selection.'
    await supabase.rpc('log_school_admin_event', { p_school_id: schoolId, p_action: 'audit_log.exported', p_module: 'Settings', p_entity_type: 'audit_log', p_entity_id: schoolId, p_details: { rows: all.length, scope, module: module || null, from: from || null, to: to || null } })
    if (all.length >= LIMIT) pushNotice({ tone: 'warning', title: 'Latest 5,000 records only', body: 'Choose a shorter period for older records.' })
    return tableDoc({
      title: 'Audit log', filters: scope === 'all' ? 'All records' : describeFilters(fields),
      head: ['Date and time', 'User', 'Action', 'Module', 'Record', 'Result', 'Token', 'Details'], widths: [13, 18, 18, 12, 14, 9, 12, 26],
      rows: all.map(r => [new Date(r.created_at).toLocaleString('en-IN'), r.actor_email || 'System', actionLabel(r.action), r.module, r.entity_id, r.result, r.request_token, r.details && Object.keys(r.details).length ? JSON.stringify(r.details) : '']),
    })
  }

  return <section className="ax-card">
    <div className="ax-card-head"><p className="ax-muted ax-small">Audit records are append-only. They cannot be edited or deleted, and never contain passwords or secrets.</p><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'audit', label: 'Audit log', build }]}/></div>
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
