import { useEffect, useMemo, useState } from 'react'
import { Lock } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { readableError, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'
import type { PageOption } from './UsersPasswords'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }
const ROLES = ['Teacher', 'Staff', 'Cashier-Staff', 'Accountant-Staff', 'Principal', 'Assistant Principal', 'Correspondent', 'Academic Director']

export default function RolesPermissions({ schoolId, pushNotice, pageOptions, roleDefaults }: Shared & { pageOptions: PageOption[]; roleDefaults: Record<string, string[]> }) {
  const [templates, setTemplates] = useState<Record<string, string[]>>({})
  const [userCounts, setUserCounts] = useState<Record<string, number>>({})
  const [role, setRole] = useState('Teacher')
  const [pages, setPages] = useState<string[]>([])
  const [applyExisting, setApplyExisting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')

  const load = async () => {
    const [{ data, error }, { data: users }] = await Promise.all([
      supabase.from('school_role_access_templates').select('role,allowed_pages').eq('school_id', schoolId),
      supabase.from('school_user_roles').select('role').eq('school_id', schoolId),
    ])
    if (error) { setLoadError(readableError(error)); return }
    setLoadError('')
    setTemplates(Object.fromEntries((data || []).map(row => [row.role, row.allowed_pages || []])))
    const counts: Record<string, number> = {}
    for (const row of users || []) counts[row.role] = (counts[row.role] || 0) + 1
    setUserCounts(counts)
  }
  useEffect(() => { void load() }, [schoolId])

  const effective = (r: string) => templates[r] || roleDefaults[r] || []
  useEffect(() => { setPages(effective(role)); setApplyExisting(false) }, [role, templates])

  const groups = useMemo(() => Array.from(new Set(pageOptions.map(o => o.parent))), [pageOptions])
  const dirty = JSON.stringify([...pages].sort()) !== JSON.stringify([...effective(role)].sort()) || (!templates[role] && pages.length > 0)

  const save = async () => {
    setSaving(true)
    const { data, error } = await supabase.rpc('save_role_access_template', { p_school_id: schoolId, p_role: role, p_pages: pages, p_apply_to_existing: applyExisting })
    setSaving(false)
    if (error) { pushNotice({ tone: 'error', title: 'Role permissions not saved', body: readableError(error) }); return }
    await load()
    pushNotice({ tone: 'success', title: 'User access permissions updated', body: `${role}: ${pages.length} pages.${applyExisting ? ` Applied to ${data ?? 0} existing user${data === 1 ? '' : 's'}.` : ' Existing users keep their current access.'}`, action: { label: 'View details', section: 'Audit Log' } })
  }

  if (loadError) return <div className="ax-card"><p className="ax-error-text">{loadError}</p></div>

  return <div className="ax-roles">
    <nav className="ax-card ax-role-list" aria-label="Roles">
      {ROLES.map(r => <button key={r} type="button" className={r === role ? 'active' : ''} onClick={() => setRole(r)}>
        <b>{r}</b><small>{effective(r).length} pages · {userCounts[r] || 0} users{templates[r] ? '' : ' · default'}</small>
      </button>)}
      <div className="ax-role-locked"><Lock size={13} /><span><b>Admin</b><small>Full access, including Settings</small></span></div>
    </nav>
    <section className="ax-card">
      <div className="ax-card-head"><div><h3>{role} page access</h3><p className="ax-muted">New {role.toLowerCase()} accounts start with these pages. Settings pages are Admin-only and cannot be granted.</p></div><span className="ax-muted">{pages.length} selected</span></div>
      {role === 'Teacher'
        ? <p className="ax-muted"><Lock size={13} /> Teacher logins have <b>no app access</b>. Teachers only use the Teacher Attendance Portal with their Teacher ID and login password. This cannot be changed.</p>
        : <div className="ax-page-groups">{groups.map(group => <fieldset key={group}><legend>{group}</legend>
        {pageOptions.filter(o => o.parent === group).map(o => <label key={o.child} className="ax-check"><input type="checkbox" checked={pages.includes(o.child)} onChange={() => setPages(pages.includes(o.child) ? pages.filter(p => p !== o.child) : [...pages, o.child])} /> {o.label}</label>)}
      </fieldset>)}</div>}
      <label className="ax-check ax-apply"><input type="checkbox" checked={applyExisting} onChange={event => setApplyExisting(event.target.checked)} /> Also apply to the {userCounts[role] || 0} existing {role} account{userCounts[role] === 1 ? '' : 's'}</label>
      <div className="ax-form-footer">
        <button type="button" className="secondary-action" onClick={() => setPages(effective(role))}>Reset</button>
        <button type="button" className="primary-action" disabled={saving || (!dirty && !applyExisting)} onClick={save}>{saving ? 'Saving…' : 'Save permissions'}</button>
      </div>
    </section>
  </div>
}
