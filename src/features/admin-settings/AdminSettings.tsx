import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { planState, readableError, type Tenant } from './api'
import SchoolInformation from './SchoolInformation'
import PeopleIdFormat, { SessionSettings, type SessionSettingsProps } from './PeopleIdFormat'
import UsersPasswords, { type PageOption, type PersonOption } from './UsersPasswords'
import RolesPermissions from './RolesPermissions'
import DataStorage from './DataStorage'
import AuditLog from './AuditLog'
import type { SettingsSection } from './sections'
import { LockedFeature } from '../subscription/FeatureGate'
import { isLocked, useEntitlements } from '../subscription/entitlements'
import '../common/common.css'
import './AdminSettings.css'

const Billing = lazy(() => import('../subscription/Billing'))
const TeacherAttendancePasswords = lazy(() => import('../../components/TeacherAttendancePasswords'))


export type NoticeTone = 'success' | 'warning' | 'error' | 'info'
export type Notice = { id: string; tone: NoticeTone; title: string; body?: string; action?: { label: string; section: SettingsSection }; sticky?: boolean }
export type PushNotice = (notice: Omit<Notice, 'id'>) => void

const SECTION_INTRO: Record<string, { eyebrow: string; text: string }> = {
  'School Information': { eyebrow: 'SCHOOL IDENTITY', text: 'Registered school details, logo, contact number and ID format.' },
  'Users & Passwords': { eyebrow: 'USER ACCESS', text: 'Logins, roles, permissions, password resets and teacher QR attendance passwords.' },
  'Connectors': { eyebrow: 'CONNECTORS', text: 'SMS, bus GPS, Safety Camera and the AI Assistant.' },
  'Data & Storage': { eyebrow: 'DATA & STORAGE', text: 'Actual file storage used by this school and available upgrades.' },
  'Subscription & Billing': { eyebrow: 'SUBSCRIPTION', text: 'Your plan, usage, payments and invoices.' },
  'Audit Log': { eyebrow: 'SECURITY & COMPLIANCE', text: 'Append-only record of administrative activity.' },
}
const ACCESS_TABS = ['Accounts', 'Roles & permissions', 'QR attendance passwords', 'Sign-in time'] as const

const ICONS = { success: CheckCircle2, warning: AlertTriangle, error: XCircle, info: Info }

export default function AdminSettings({ schoolId, schoolName, section, userRole, onNavigate, people, session, pageOptions, roleDefaults, notify, connectors }: {
  schoolId: string
  schoolName: string
  section: string
  userRole: string
  onNavigate: (section: SettingsSection) => void
  people: PersonOption[]
  session: SessionSettingsProps
  pageOptions: PageOption[]
  roleDefaults: Record<string, string[]>
  notify: (message: string) => void
  /** the Connectors page; it needs the workspace, so the app builds it */
  connectors: (pushNotice: PushNotice) => ReactNode
}) {
  const [tenant, setTenant] = useState<Tenant | null>(null)
  const [tenantError, setTenantError] = useState('')
  const [notices, setNotices] = useState<Notice[]>([])
  const [accessTab, setAccessTab] = useState<typeof ACCESS_TABS[number]>('Accounts')

  const pushNotice = useCallback<PushNotice>(notice => {
    const id = crypto.randomUUID()
    setNotices(current => [{ ...notice, id }, ...current.filter(item => item.title !== notice.title)].slice(0, 5))
    if (!notice.sticky && notice.tone === 'success') window.setTimeout(() => setNotices(current => current.filter(item => item.id !== id)), 8000)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const loadTenant = useCallback(async () => {
    const { data, error } = await supabase.from('school_tenants').select('*').eq('school_id', schoolId).maybeSingle()
    if (error) { setTenantError(readableError(error)); return null }
    if (!data) { setTenantError('School record not found.'); return null }
    setTenantError('')
    setTenant(data as Tenant)
    return data as Tenant
  }, [schoolId])

  useEffect(() => { void loadTenant() }, [loadTenant])

  // Role templates saved under Roles & Permissions override the built-in defaults for new accounts.
  const [roleTemplates, setRoleTemplates] = useState<Record<string, string[]>>({})
  useEffect(() => {
    supabase.from('school_role_access_templates').select('role,allowed_pages').eq('school_id', schoolId)
      .then(({ data }) => setRoleTemplates(Object.fromEntries((data || []).map(row => [row.role as string, (row.allowed_pages || []) as string[]]))))
  }, [schoolId, section])
  const effectiveDefaults = useMemo(() => ({ ...roleDefaults, ...roleTemplates }), [roleDefaults, roleTemplates])

  const entitlements = useEntitlements(schoolId)
  // Standing account alerts, computed from real data only.
  const standing = useMemo<Notice[]>(() => {
    if (!tenant) return []
    const list: Notice[] = []
    const plan = planState(tenant)
    if (section === 'Subscription & Billing') return list
    if (plan.expired) list.push({ id: 'plan-expired', tone: 'error', title: plan.isTrial ? 'Free trial expired' : 'Subscription expired', body: `Expired on ${plan.end ? plan.end.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' }) : '—'}. Your school data is preserved.`, action: { label: 'View plans', section: 'Subscription & Billing' }, sticky: true })
    else if (plan.daysLeft !== null && plan.daysLeft <= 7) list.push({ id: 'plan-soon', tone: 'warning', title: `${plan.isTrial ? 'Trial' : 'Subscription'} expires in ${plan.daysLeft} day${plan.daysLeft === 1 ? '' : 's'}`, action: { label: 'View details', section: 'Subscription & Billing' }, sticky: true })
    return list
  }, [tenant, section])

  if (userRole !== 'Admin') {
    return <section className="workspace-panel ax-settings-restricted"><ShieldCheck size={28} /><h2>Settings are restricted</h2><p>Only the school Admin can open Settings.</p></section>
  }

  const intro = SECTION_INTRO[section] || SECTION_INTRO['School Information']
  const allNotices = [...notices, ...standing.filter(item => !notices.some(n => n.title === item.title))]
  const shared = { schoolId, tenant, reloadTenant: loadTenant, pushNotice }

  let body: ReactNode
  if (section === 'Connectors') body = connectors(pushNotice)
  else if (tenantError) body = <div className="ax-empty-state ax-error-state"><XCircle size={20} /><div><b>Settings could not load</b><p>{tenantError}</p></div></div>
  else if (section === 'Users & Passwords') body = <>
    <div className="pg-tabs" role="tablist">{ACCESS_TABS.map(t => <button key={t} type="button" role="tab" aria-selected={accessTab === t} onClick={() => setAccessTab(t)}>{t}</button>)}</div>
    {accessTab === 'Accounts' ? <UsersPasswords {...shared} people={people} pageOptions={pageOptions} roleDefaults={effectiveDefaults} />
      : accessTab === 'Roles & permissions' ? <RolesPermissions {...shared} pageOptions={pageOptions} roleDefaults={roleDefaults} />
      : accessTab === 'Sign-in time' ? <SessionSettings session={session} />
      : isLocked(entitlements, 'academic.qr_attendance') ? <LockedFeature feature="academic.qr_attendance" planName={entitlements?.plan_name || 'current'} isAdmin onPlans={() => onNavigate('Subscription & Billing')} />
      : <Suspense fallback={<div className="ax-card ax-skeleton">Loading…</div>}><TeacherAttendancePasswords schoolId={schoolId} teachers={people.filter(p => p.type === 'Teacher').map(p => ({ id: p.id, name: p.name }))} notify={notify} /></Suspense>}
  </>
  else if (section === 'Data & Storage') body = <DataStorage schoolId={schoolId} tenant={shared.tenant} pushNotice={shared.pushNotice} />
  else if (section === 'Subscription & Billing') body = <Suspense fallback={<div className="ax-card ax-skeleton">Loading your subscription…</div>}><Billing schoolId={schoolId} pushNotice={pushNotice} /></Suspense>
  else if (section === 'Audit Log') body = <AuditLog {...shared} />
  else body = <><SchoolInformation {...shared} /><PeopleIdFormat {...shared} /></>

  return <div className="ax-settings">
    {section !== 'Connectors' && <header className="ax-settings-header">
      <div><span className="section-eyebrow">{intro.eyebrow}</span><p>{intro.text}</p></div>
      <span className="ax-admin-chip"><ShieldCheck size={14} /> Admin only · {tenant?.school_name || schoolName}</span>
    </header>}
    {allNotices.length > 0 && <div className="ax-notices" role="status" aria-live="polite">
      {allNotices.map(notice => {
        const Icon = ICONS[notice.tone]
        return <div key={notice.id} className={'ax-notice ax-notice-' + notice.tone}>
          <Icon size={17} />
          <div><b>{notice.title}</b>{notice.body && <span>{notice.body}</span>}</div>
          {notice.action && notice.action.section !== section && <button type="button" className="ax-link-button" onClick={() => onNavigate(notice.action!.section)}>{notice.action.label}</button>}
          {!notice.id.startsWith('plan-') && <button type="button" className="ax-icon-button" aria-label="Dismiss" onClick={() => setNotices(current => current.filter(item => item.id !== notice.id))}><X size={15} /></button>}
        </div>
      })}
    </div>}
    {body}
  </div>
}
