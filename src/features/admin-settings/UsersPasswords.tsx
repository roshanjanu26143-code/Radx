import { publicOrigin } from '../desktop/bridge'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Copy, KeyRound, Mail, MoreHorizontal, Search, ShieldAlert, UserPlus, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ConfirmDialog } from '../../components/AppUI'
import { callPasswordFunction, formatDate, readableError, type RoleAccount, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }
export type PersonOption = { id: string; type: string; name: string; details: Record<string, string> }
export type PageOption = { parent: string; child: string; label: string }

/** Teacher logins have no app pages; they only use the Teacher Attendance Portal (also enforced by a DB trigger). */
export const TEACHER_PAGES: string[] = []
const ROLES = ['Teacher', 'Staff', 'Cashier-Staff', 'Accountant-Staff', 'Principal', 'Assistant Principal', 'Correspondent', 'Academic Director']
const RESET_LABEL: Record<string, string> = { none: 'Set by Admin at creation', temporary_issued: 'Temporary password issued', admin_set: 'Set by Admin', reset_email_sent: 'Reset link sent', changed: 'Changed by user' }

type Row = { key: string; account: RoleAccount | null; person: PersonOption | null }
type Secret = { email: string; name: string; password: string }

const initials = (name: string) => name.replace(/^(mr|mrs|ms|dr)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || '?'

export default function UsersPasswords({ schoolId, pushNotice, people, pageOptions, roleDefaults }: Shared & { people: PersonOption[]; pageOptions: PageOption[]; roleDefaults: Record<string, string[]> }) {
  const [accounts, setAccounts] = useState<RoleAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'Teacher' | 'Staff' | 'other' | 'no_login'>('all')
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [secret, setSecret] = useState<Secret | null>(null)
  const [accessFor, setAccessFor] = useState<RoleAccount | null>(null)
  const [passwordFor, setPasswordFor] = useState<RoleAccount | null>(null)
  const [createFor, setCreateFor] = useState<PersonOption | 'invite' | null>(null)
  const [removeFor, setRemoveFor] = useState<RoleAccount | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setLoading(true)
    const { data, error } = await supabase.from('school_user_roles')
      .select('id,email,role,allowed_pages,status,person_id,must_change_password,password_changed_at,password_reset_status,password_reset_at,created_at')
      .eq('school_id', schoolId).order('created_at', { ascending: false })
    setLoading(false)
    if (error) { setLoadError(readableError(error)); return }
    setLoadError('')
    setAccounts((data || []).map(row => ({ ...row, allowed_pages: row.allowed_pages || [] })) as RoleAccount[])
  }
  useEffect(() => { void load() }, [schoolId])

  const rows = useMemo<Row[]>(() => {
    const staffPeople = people.filter(p => p.type === 'Teacher' || p.type === 'Staff')
    const list: Row[] = accounts.map(account => ({ key: account.id, account, person: staffPeople.find(p => p.id === account.person_id) || null }))
    for (const person of staffPeople) if (!accounts.some(a => a.person_id === person.id)) list.push({ key: 'p:' + person.id, account: null, person })
    const q = query.trim().toLowerCase()
    return list.filter(row => {
      const role = row.account?.role || row.person?.type || ''
      if (filter === 'no_login' && row.account) return false
      if ((filter === 'Teacher' || filter === 'Staff') && role !== filter) return false
      if (filter === 'other' && (role === 'Teacher' || role === 'Staff')) return false
      if (!q) return true
      return [row.person?.name, row.person?.id, row.account?.email, role].some(v => v?.toLowerCase().includes(q))
    })
  }, [accounts, people, query, filter])

  const pageLabel = (page: string) => pageOptions.find(o => o.child === page)?.label || page

  const runPassword = async (account: RoleAccount, action: 'generate_temporary' | 'send_reset_email' | 'force_change', extra: Record<string, unknown> = {}) => {
    setMenuFor(null); setBusy(true)
    try {
      const result = await callPasswordFunction<{ temporary_password?: string }>({ action, school_id: schoolId, role_user_id: account.id, ...extra })
      const person = people.find(p => p.id === account.person_id)
      if (action === 'generate_temporary' && result.temporary_password) {
        setSecret({ email: account.email, name: person?.name || account.email, password: result.temporary_password })
        pushNotice({ tone: 'success', title: 'Password reset initiated', body: `Temporary password generated for ${account.email}. They must change it at next login.`, action: { label: 'View details', section: 'Audit Log' } })
      } else if (action === 'send_reset_email') {
        pushNotice({ tone: 'success', title: 'Password reset initiated', body: `A reset link was emailed to ${account.email}.` })
      } else {
        pushNotice({ tone: 'success', title: extra.required === false ? 'Forced password change cleared' : 'Password change required at next login', body: account.email })
      }
      await load()
    } catch (error) {
      pushNotice({ tone: 'error', title: 'Password action failed', body: readableError(error) })
    } finally { setBusy(false) }
  }

  const toggleStatus = async (account: RoleAccount) => {
    setMenuFor(null)
    const next = account.status === 'active' ? 'suspended' : 'active'
    const { error } = await supabase.from('school_user_roles').update({ status: next, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', account.id)
    if (error) { pushNotice({ tone: 'error', title: 'Account status not changed', body: readableError(error) }); return }
    await load()
    pushNotice({ tone: next === 'active' ? 'success' : 'warning', title: `Account ${next === 'active' ? 'activated' : 'suspended'}`, body: account.email })
  }

  const remove = async () => {
    if (!removeFor) return
    const { error } = await supabase.from('school_user_roles').delete().eq('school_id', schoolId).eq('id', removeFor.id)
    setRemoveFor(null)
    if (error) { pushNotice({ tone: 'error', title: 'Access not removed', body: readableError(error) }); return }
    await load()
    pushNotice({ tone: 'warning', title: 'School access removed', body: 'The person can no longer open this school. Their profile is unchanged.' })
  }

  return <div className="ax-stack">
    <section className="ax-card">
      <div className="ax-toolbar">
        <div className="ax-search"><Search size={15} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, ID or email" aria-label="Search users" /></div>
        <div className="ax-segmented" role="tablist">
          {([['all', 'All'], ['Teacher', 'Teachers'], ['Staff', 'Staff'], ['other', 'Other roles'], ['no_login', 'No login']] as const).map(([key, label]) =>
            <button key={key} type="button" role="tab" aria-selected={filter === key} className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
        <button type="button" className="primary-action" onClick={() => setCreateFor('invite')}><UserPlus size={15} /> Add user</button>
      </div>
      <p className="ax-muted ax-small"><ShieldAlert size={13} /> Stored passwords are never shown. Use a temporary password or a reset link. Temporary passwords are shown once and are not saved anywhere.</p>

      {loadError ? <p className="ax-error-text">{loadError}</p> : loading ? <p className="ax-muted">Loading users…</p> : rows.length === 0 ? <div className="ax-empty-state"><div><b>No users match</b><p>Create teacher and staff profiles from Admission, then give them a login here.</p></div></div> :
        <div className="ax-table-wrap"><table className="ax-table ax-user-table">
          <thead><tr><th>Person</th><th>Role</th><th>Login</th><th>App access</th><th>Status</th><th>Password</th><th /></tr></thead>
          <tbody>{rows.map(({ key, account, person }) => {
            const name = person?.name || account?.email.split('@')[0] || '—'
            const role = account?.role || person?.type || '—'
            return <tr key={key}>
              <td><div className="ax-person"><span className="ax-avatar">{initials(name)}</span><div><b>{name}</b><small className="ax-mono">{person?.id || account?.person_id || 'No profile linked'}</small></div></div></td>
              <td>{role}</td>
              <td>{account ? <span className="ax-email">{account.email}</span> : <span className="ax-muted">No login</span>}</td>
              <td>{account ? <div className="ax-chips">{account.allowed_pages.slice(0, 3).map(page => <span key={page} className="ax-chip">{pageLabel(page)}</span>)}{account.allowed_pages.length > 3 && <span className="ax-chip ax-chip-muted">+{account.allowed_pages.length - 3}</span>}{account.allowed_pages.length === 0 && <span className="ax-muted">No pages</span>}</div> : '—'}</td>
              <td>{account ? <span className={'ax-status ax-status-' + account.status}>{account.status === 'active' ? 'Active' : 'Suspended'}</span> : <span className="ax-status ax-status-none">Not created</span>}</td>
              <td>{account ? <div className="ax-pw"><small>{RESET_LABEL[account.password_reset_status] || account.password_reset_status}</small><small className="ax-muted">Last change: {formatDate(account.password_changed_at || account.created_at)}</small>{account.must_change_password && <span className="ax-chip ax-chip-warn">Must change at next login</span>}</div> : '—'}</td>
              <td className="ax-cell-actions">
                {account ? <div className="ax-menu-wrap">
                  <button type="button" className="secondary-action ax-compact" disabled={busy} onClick={() => setMenuFor(menuFor === account.id ? null : account.id)} aria-haspopup="menu" aria-expanded={menuFor === account.id}><KeyRound size={14} /> Manage <MoreHorizontal size={14} /></button>
                  {menuFor === account.id && <div className="ax-menu" role="menu">
                    <button type="button" role="menuitem" onClick={() => runPassword(account, 'generate_temporary')}>Generate temporary password</button>
                    <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setPasswordFor(account) }}>Set password</button>
                    <button type="button" role="menuitem" onClick={() => runPassword(account, 'send_reset_email', { redirect_to: publicOrigin() })}><Mail size={13} /> Email reset link</button>
                    <button type="button" role="menuitem" onClick={() => runPassword(account, 'force_change', { required: !account.must_change_password })}>{account.must_change_password ? 'Clear forced change' : 'Force change at next login'}</button>
                    <hr />
                    <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setAccessFor(account) }}>Edit role & access</button>
                    <button type="button" role="menuitem" onClick={() => toggleStatus(account)}>{account.status === 'active' ? 'Suspend account' : 'Activate account'}</button>
                    <button type="button" role="menuitem" className="ax-danger-text" onClick={() => { setMenuFor(null); setRemoveFor(account) }}>Remove school access</button>
                  </div>}
                </div> : person && <button type="button" className="secondary-action ax-compact" onClick={() => setCreateFor(person)}><UserPlus size={14} /> Create login</button>}
              </td>
            </tr>
          })}</tbody>
        </table></div>}
    </section>

    {secret && <OneTimeSecret secret={secret} onClose={() => setSecret(null)} />}
    {passwordFor && <SetPasswordDialog account={passwordFor} schoolId={schoolId} onClose={() => setPasswordFor(null)} onDone={async message => { setPasswordFor(null); await load(); pushNotice({ tone: 'success', title: 'Password reset initiated', body: message }) }} onError={message => pushNotice({ tone: 'error', title: 'Password not set', body: message })} />}
    {accessFor && <AccessDialog account={accessFor} pageOptions={pageOptions} roleDefaults={roleDefaults} onClose={() => setAccessFor(null)} onSave={async (role, pages) => {
      const { error } = await supabase.from('school_user_roles').update({ role, allowed_pages: pages, updated_at: new Date().toISOString() }).eq('school_id', schoolId).eq('id', accessFor.id)
      if (error) { pushNotice({ tone: 'error', title: 'Access not updated', body: readableError(error) }); return }
      setAccessFor(null); await load()
      pushNotice({ tone: 'success', title: 'User access permissions updated', body: accessFor.email, action: { label: 'View details', section: 'Audit Log' } })
    }} />}
    {createFor && <CreateLoginDialog schoolId={schoolId} person={createFor === 'invite' ? null : createFor} people={people.filter(p => (p.type === 'Teacher' || p.type === 'Staff') && !accounts.some(a => a.person_id === p.id))} pageOptions={pageOptions} roleDefaults={roleDefaults}
      onClose={() => setCreateFor(null)}
      onCreated={async (result, label) => { setCreateFor(null); await load(); if (result) setSecret(result); pushNotice({ tone: 'success', title: label, action: { label: 'View details', section: 'Audit Log' } }) }}
      onError={message => pushNotice({ tone: 'error', title: 'Account not created', body: message })} />}
    <ConfirmDialog open={!!removeFor} title="Remove school access?" message={`${removeFor?.email || ''} will no longer be able to open this school. Their profile and records are kept.`} confirmLabel="Remove access" onConfirm={remove} onCancel={() => setRemoveFor(null)} />
  </div>
}

function OneTimeSecret({ secret, onClose }: { secret: Secret; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const [revealed, setRevealed] = useState(false)
  return <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-secret-title">
    <div className="ax-modal ax-modal-narrow">
      <header><h3 id="ax-secret-title">Temporary password</h3></header>
      <p>For <b>{secret.name}</b> · <span className="ax-mono">{secret.email}</span></p>
      <div className="ax-secret-box"><span className="ax-mono">{revealed ? secret.password : '•'.repeat(secret.password.length)}</span>
        <button type="button" className="ax-link-button" onClick={() => setRevealed(!revealed)}>{revealed ? 'Hide' : 'Show'}</button>
        <button type="button" className="secondary-action ax-compact" onClick={async () => { await navigator.clipboard.writeText(secret.password); setCopied(true) }}><Copy size={14} /> {copied ? 'Copied' : 'Copy'}</button>
      </div>
      <p className="ax-warning-text">This password is shown only once and is not saved anywhere. Share it privately. The user must change it at the next login.</p>
      <footer><button type="button" className="primary-action" onClick={onClose}>I have shared it, close</button></footer>
    </div>
  </div>
}

function SetPasswordDialog({ account, schoolId, onClose, onDone, onError }: { account: RoleAccount; schoolId: string; onClose: () => void; onDone: (message: string) => void; onError: (message: string) => void }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [force, setForce] = useState(account.role !== 'Teacher')
  const [busy, setBusy] = useState(false)
  const valid = password.length >= 8 && password.length <= 72 && /[A-Za-z]/.test(password) && /\d/.test(password)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid || password !== confirm) return
    setBusy(true)
    try { await callPasswordFunction({ action: 'set_password', school_id: schoolId, role_user_id: account.id, password, force_change: force }); setPassword(''); setConfirm(''); onDone(`New password set for ${account.email}.${force ? ' They must change it at next login.' : ''}`) }
    catch (error) { onError(readableError(error)) } finally { setBusy(false) }
  }
  return <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-setpw-title">
    <form className="ax-modal ax-modal-narrow" onSubmit={submit} autoComplete="off">
      <header><h3 id="ax-setpw-title">Set password</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
      <p className="ax-muted">{account.email}</p>
      {account.role === 'Teacher' && <p className="ax-muted ax-small">This also changes the teacher's QR attendance password.</p>}
      <label>New password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required /></label>
      <label>Confirm password<input type="password" value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="new-password" required /></label>
      {password && !valid && <small className="ax-error-text">8-72 characters with letters and numbers.</small>}
      {confirm && password !== confirm && <small className="ax-error-text">Passwords do not match.</small>}
      <label className="ax-check"><input type="checkbox" checked={force} onChange={event => setForce(event.target.checked)} /> Require a password change at next login</label>
      <footer><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="submit" className="primary-action" disabled={busy || !valid || password !== confirm}>{busy ? 'Saving…' : 'Set password'}</button></footer>
    </form>
  </div>
}

function PagePicker({ pages, setPages, pageOptions }: { pages: string[]; setPages: (pages: string[]) => void; pageOptions: PageOption[] }) {
  const groups = Array.from(new Set(pageOptions.map(o => o.parent)))
  return <div className="ax-page-groups">{groups.map(group => <fieldset key={group}><legend>{group}</legend>
    {pageOptions.filter(o => o.parent === group).map(o => <label key={o.child} className="ax-check"><input type="checkbox" checked={pages.includes(o.child)} onChange={() => setPages(pages.includes(o.child) ? pages.filter(p => p !== o.child) : [...pages, o.child])} /> {o.label}</label>)}
  </fieldset>)}</div>
}

function AccessDialog({ account, pageOptions, roleDefaults, onClose, onSave }: { account: RoleAccount; pageOptions: PageOption[]; roleDefaults: Record<string, string[]>; onClose: () => void; onSave: (role: string, pages: string[]) => void }) {
  const [role, setRole] = useState(account.role)
  const [pages, setPages] = useState<string[]>(account.allowed_pages)
  const linked = account.role === 'Teacher' || account.role === 'Staff'
  return <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-access-title">
    <div className="ax-modal ax-modal-wide">
      <header><h3 id="ax-access-title">Role & app access</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
      <p className="ax-muted">{account.email}</p>
      <div className="ax-form-grid">
        <label>Role<select value={role} disabled={linked} onChange={event => setRole(event.target.value)}>{ROLES.filter(r => linked ? r === account.role : r !== 'Teacher' && r !== 'Staff').map(r => <option key={r}>{r}</option>)}</select>{linked && <small className="ax-muted">Linked to a {account.role.toLowerCase()} profile.</small>}</label>
        <div className="ax-inline-actions">{roleDefaults[role] && <button type="button" className="ax-link-button" onClick={() => setPages(roleDefaults[role])}>Apply {role} defaults</button>}<span className="ax-muted">{pages.length} pages selected</span></div>
      </div>
      {account.role === 'Teacher'
        ? <p className="ax-muted">Teacher logins have <b>no app access</b>. They only use the Teacher Attendance Portal, with their Teacher ID and this login password.</p>
        : <PagePicker pages={pages} setPages={setPages} pageOptions={pageOptions} />}
      <p className="ax-muted ax-small">Settings pages are Admin-only and cannot be granted. The server validates every change.</p>
      <footer><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="button" className="primary-action" onClick={() => onSave(role, account.role === 'Teacher' ? TEACHER_PAGES : pages)}>Save access</button></footer>
    </div>
  </div>
}

function CreateLoginDialog({ schoolId, person, people, pageOptions, roleDefaults, onClose, onCreated, onError }: {
  schoolId: string; person: PersonOption | null; people: PersonOption[]; pageOptions: PageOption[]; roleDefaults: Record<string, string[]>
  onClose: () => void; onCreated: (secret: Secret | null, label: string) => void; onError: (message: string) => void
}) {
  const [role, setRole] = useState(person?.type || 'Teacher')
  const [personId, setPersonId] = useState(person?.id || '')
  const selected = person || people.find(p => p.id === personId) || null
  const [email, setEmail] = useState(person?.details.email || '')
  const [pages, setPages] = useState<string[]>(roleDefaults[person?.type || 'Teacher'] || [])
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const linked = role === 'Teacher' || role === 'Staff'
  const isTeacher = role === 'Teacher'
  const passwordValid = password.length >= 8 && password.length <= 72 && /[A-Za-z]/.test(password) && /\d/.test(password)
  const changeRole = (next: string) => { setRole(next); setPages(roleDefaults[next] || []); if (!person) setPersonId('') }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const cleanEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) { onError('Enter a valid login email.'); return }
    setBusy(true)
    try {
      if (linked) {
        if (!selected) throw new Error(`Select the ${role.toLowerCase()} profile.`)
        if (isTeacher) {
          if (!passwordValid) throw new Error('Password must be 8-72 characters with letters and numbers.')
          if (password !== confirm) throw new Error('Passwords do not match.')
          await callPasswordFunction({ action: 'create_login', school_id: schoolId, person_id: selected.id, email: cleanEmail, role, allowed_pages: TEACHER_PAGES, password })
          setPassword(''); setConfirm('')
          onCreated(null, `Teacher login created for ${selected.name}. They use Teacher ID ${selected.id} and this password on the QR attendance portal.`)
        } else {
          const result = await callPasswordFunction<{ temporary_password: string }>({ action: 'create_login', school_id: schoolId, person_id: selected.id, email: cleanEmail, role, allowed_pages: pages })
          onCreated({ email: cleanEmail, name: selected.name, password: result.temporary_password }, `New ${role.toLowerCase()} account created`)
        }
      } else {
        const { data, error } = await supabase.functions.invoke('invite-school-user', { body: { school_id: schoolId, email: cleanEmail, role, allowed_pages: pages } })
        if (error || !data?.success) throw new Error(data?.error || error?.message || 'Invitation could not be sent.')
        onCreated(null, `${role} invited. They set their own password from the email link.`)
      }
    } catch (error) { onError(readableError(error)) } finally { setBusy(false) }
  }

  return <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-create-title">
    <form className="ax-modal ax-modal-wide" onSubmit={submit}>
      <header><h3 id="ax-create-title">{person ? `Create login for ${person.name}` : 'Add user'}</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
      <div className="ax-form-grid">
        <label>Role<select value={role} disabled={!!person} onChange={event => changeRole(event.target.value)}>{ROLES.map(r => <option key={r}>{r}</option>)}</select></label>
        {linked && !person && <label>{role} profile<select value={personId} onChange={event => { setPersonId(event.target.value); const p = people.find(x => x.id === event.target.value); if (p?.details.email) setEmail(p.details.email) }} required><option value="">Choose a profile</option>{people.filter(p => p.type === role).map(p => <option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}</select></label>}
        {person && <label>Employee ID<input value={person.id} disabled /></label>}
        <label className="ax-span-2">Login email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required placeholder="name@school.com" /></label>
      </div>
      {isTeacher ? <>
        <div className="ax-form-grid">
          <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required /></label>
          <label>Confirm password<input type="password" value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="new-password" required /></label>
        </div>
        {password && !passwordValid && <small className="ax-error-text">8-72 characters with letters and numbers.</small>}
        {confirm && password !== confirm && <small className="ax-error-text">Passwords do not match.</small>}
        <p className="ax-muted ax-small">This is also the teacher's <b>QR attendance password</b>. Teachers sign in to the Teacher Attendance Portal with their Teacher ID and this password. Teacher logins cannot open the app; they only use the portal.</p>
      </> : <>
        <p className="ax-muted ax-small">{linked ? 'A temporary password is generated on the server and shown to you once. The user must change it at first login.' : 'An invitation email is sent. The user sets their own password.'}</p>
        <PagePicker pages={pages} setPages={setPages} pageOptions={pageOptions} />
      </>}
      <footer><button type="button" className="secondary-action" onClick={onClose}>Cancel</button><button type="submit" className="primary-action" disabled={busy || (isTeacher && (!passwordValid || password !== confirm))}>{busy ? 'Creating…' : linked ? 'Create login' : 'Send invitation'}</button></footer>
    </form>
  </div>
}
