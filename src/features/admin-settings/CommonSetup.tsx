import { useEffect, useMemo, useState } from 'react'
import { BadgeCheck, GraduationCap, Bus, Briefcase, Users, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { formatPeopleId, readableError, type IdSequence, type PeopleCategory, type Tenant } from './api'
import type { PushNotice } from './AdminSettings'
import ConnectorsHub from '../connectors/ConnectorsHub'

type Shared = { schoolId: string; tenant: Tenant | null; reloadTenant: () => Promise<Tenant | null>; pushNotice: PushNotice }
export type SessionSettingsProps = {
  adminKeepSignedIn: boolean; setAdminKeepSignedIn: (value: boolean) => void
  adminAutoLogout: string; setAdminAutoLogout: (value: string) => void
  roleAutoLogout: string; setRoleAutoLogout: (value: string) => void
}

const CATEGORIES: { key: PeopleCategory; label: string; icon: typeof Users; fallback: string }[] = [
  { key: 'student', label: 'Student', icon: GraduationCap, fallback: 'ADM' },
  { key: 'teacher', label: 'Teacher', icon: Users, fallback: 'TCH' },
  { key: 'staff', label: 'Staff', icon: Briefcase, fallback: 'STF' },
  { key: 'driver_cleaner', label: 'Driver & Cleaner', icon: Bus, fallback: 'DC' },
]
const PREFIX_RE = /^[A-Z][A-Z0-9]{1,5}$/
const SHORT_RE = /^[A-Z0-9]{2,8}$/
const LOGOUT_OPTIONS = ['15 minutes', '30 minutes', '1 hour', '4 hours', '8 hours', '12 hours', '24 hours']

type Draft = Record<PeopleCategory, { prefix: string; next: number }>

export default function CommonSetup({ schoolId, tenant, reloadTenant, pushNotice, session, onOpenConnector }: Shared & { session: SessionSettingsProps; onOpenConnector?: (navChild: string) => void }) {
  const [saved, setSaved] = useState<Draft | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [shortName, setShortName] = useState('')
  const [loadError, setLoadError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    const { data, error } = await supabase.from('school_people_id_sequences').select('category,prefix,next_value').eq('school_id', schoolId)
    if (error) { setLoadError(readableError(error)); return }
    const rows = (data || []) as IdSequence[]
    const next = Object.fromEntries(CATEGORIES.map(c => { const row = rows.find(r => r.category === c.key); return [c.key, { prefix: row?.prefix || c.fallback, next: row?.next_value || 1 }] })) as Draft
    setSaved(next); setDraft(next); setLoadError('')
  }
  useEffect(() => { void load() }, [schoolId])
  useEffect(() => { setShortName(tenant?.school_short_name || '') }, [tenant?.school_short_name])

  const errors = useMemo(() => {
    const list: string[] = []
    if (!draft) return list
    if (shortName && !SHORT_RE.test(shortName)) list.push('School short name must be 2-8 letters or digits.')
    const seen = new Set<string>()
    for (const c of CATEGORIES) {
      const item = draft[c.key]
      if (!PREFIX_RE.test(item.prefix)) list.push(`${c.label} prefix must start with a letter and be 2-6 letters or digits.`)
      if (seen.has(item.prefix)) list.push(`Prefix ${item.prefix} is used twice. Each category needs its own prefix.`)
      seen.add(item.prefix)
      if (!Number.isInteger(item.next) || item.next < 1 || item.next > 99999999) list.push(`${c.label} next number must be between 1 and 99,999,999.`)
    }
    return list
  }, [draft, shortName])

  const dirty = !!draft && !!saved && (shortName !== (tenant?.school_short_name || '') || CATEGORIES.some(c => draft[c.key].prefix !== saved[c.key].prefix || draft[c.key].next !== saved[c.key].next))

  const save = async () => {
    if (!draft) return
    setSaving(true)
    const { error } = await supabase.rpc('save_people_id_config', { p_school_id: schoolId, p_short_name: shortName || null, p_config: draft })
    setSaving(false); setConfirming(false)
    if (error) { pushNotice({ tone: 'error', title: 'ID format not saved', body: readableError(error) }); return }
    await Promise.all([load(), reloadTenant()])
    pushNotice({ tone: 'success', title: 'ID format updated successfully', body: 'New registrations use the new format. Existing IDs are unchanged.', action: { label: 'View details', section: 'Audit Log' } })
  }

  const update = (key: PeopleCategory, patch: Partial<{ prefix: string; next: number }>) => setDraft(current => current ? { ...current, [key]: { ...current[key], ...patch } } : current)

  return <div className="ax-stack">
    <section className="ax-card">
      <div className="ax-card-head"><div><h3>People ID configuration</h3><p className="ax-muted">Format: <span className="ax-mono">[PEOPLE PREFIX]-[SCHOOL SHORT NAME]-[SEQUENTIAL NUMBER]</span></p></div></div>
      {loadError ? <p className="ax-error-text">{loadError}</p> : !draft ? <p className="ax-muted">Loading ID settings…</p> : <>
        <div className="ax-form-grid">
          <label>School short name<input value={shortName} maxLength={8} placeholder="e.g. RADX" onChange={event => setShortName(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /><small className="ax-muted">2-8 letters or digits. Leave blank to omit it from IDs.</small></label>
        </div>
        <div className="ax-id-grid">
          {CATEGORIES.map(c => {
            const Icon = c.icon
            const item = draft[c.key]
            return <div className="ax-id-card" key={c.key}>
              <div className="ax-id-card-head"><Icon size={16} /><b>{c.label}</b></div>
              <div className="ax-id-fields">
                <label>Prefix<input value={item.prefix} maxLength={6} onChange={event => update(c.key, { prefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} aria-invalid={!PREFIX_RE.test(item.prefix)} /></label>
                <label>Next number<input type="number" min={1} max={99999999} value={item.next} onChange={event => update(c.key, { next: Math.floor(Number(event.target.value) || 0) })} /></label>
              </div>
              <div className="ax-id-preview"><span>Next {c.label} ID</span><b className="ax-mono">{formatPeopleId(item.prefix || '—', shortName, Math.max(1, item.next || 1))}</b></div>
            </div>
          })}
        </div>
        {errors.length > 0 && <ul className="ax-error-list">{errors.map(e => <li key={e}>{e}</li>)}</ul>}
        <ul className="ax-rule-list">
          <li><BadgeCheck size={14} /> Each category keeps its own sequence, allocated on the server so two simultaneous registrations never get the same number.</li>
          <li><BadgeCheck size={14} /> If a generated ID already exists, the next free number is used. Duplicate IDs are rejected.</li>
          <li><BadgeCheck size={14} /> Changing the format never modifies IDs that are already assigned.</li>
        </ul>
        <div className="ax-form-footer">
          <button type="button" className="secondary-action" disabled={!dirty} onClick={() => { setDraft(saved); setShortName(tenant?.school_short_name || '') }}>Reset</button>
          <button type="button" className="primary-action" disabled={!dirty || errors.length > 0} onClick={() => setConfirming(true)}>Review & save</button>
        </div>
      </>}
    </section>

    <section className="ax-card">
      <h3>Login and logout</h3>
      <p className="ax-muted">Control how long accounts stay signed in on this device.</p>
      <div className="ax-setting-row"><div><b>Keep Admin signed in on this device</b><small>Admin stays signed in until signing out or reaching the auto-logout time.</small></div><label className="ax-switch"><input type="checkbox" checked={session.adminKeepSignedIn} onChange={event => session.setAdminKeepSignedIn(event.target.checked)} /><span>{session.adminKeepSignedIn ? 'On' : 'Off'}</span></label></div>
      <div className="ax-setting-row"><div><b>Admin automatic logout</b><small>Sign the Admin out after this time.</small></div><select value={session.adminAutoLogout} onChange={event => session.setAdminAutoLogout(event.target.value)}>{LOGOUT_OPTIONS.map(o => <option key={o}>{o}</option>)}</select></div>
      <div className="ax-setting-row"><div><b>Role users automatic logout</b><small>Sign other role accounts out after this time.</small></div><select value={session.roleAutoLogout} onChange={event => session.setRoleAutoLogout(event.target.value)}>{LOGOUT_OPTIONS.map(o => <option key={o}>{o}</option>)}</select></div>
      <small className="ax-muted">These preferences are saved with the school workspace. Automatic expiry and remote force logout are not enforced yet.</small>
    </section>

    <ConnectorsHub schoolId={schoolId} onOpen={onOpenConnector} />

    {confirming && draft && <div className="ax-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ax-id-confirm">
      <div className="ax-modal">
        <header><h3 id="ax-id-confirm">Confirm ID format</h3><button type="button" className="ax-icon-button" aria-label="Close" onClick={() => setConfirming(false)}><X size={16} /></button></header>
        <p className="ax-muted">The next people registered will receive these IDs. Existing IDs stay as they are.</p>
        <table className="ax-table"><thead><tr><th>Category</th><th>Current next ID</th><th>New next ID</th></tr></thead><tbody>
          {CATEGORIES.map(c => <tr key={c.key}><td>{c.label}</td><td className="ax-mono">{saved ? formatPeopleId(saved[c.key].prefix, tenant?.school_short_name || '', saved[c.key].next) : '—'}</td><td className="ax-mono"><b>{formatPeopleId(draft[c.key].prefix, shortName, draft[c.key].next)}</b></td></tr>)}
        </tbody></table>
        <footer><button type="button" className="secondary-action" onClick={() => setConfirming(false)}>Back</button><button type="button" className="primary-action" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Confirm and save'}</button></footer>
      </div>
    </div>}
  </div>
}
