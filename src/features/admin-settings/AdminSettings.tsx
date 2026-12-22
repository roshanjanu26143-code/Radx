import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { planState, readableError, type Tenant } from './api'
import SchoolProfile from './SchoolProfile'
import CommonSetup, { type SessionSettingsProps } from './CommonSetup'
import UsersPasswords, { type PageOption, type PersonOption } from './UsersPasswords'
import RolesPermissions from './RolesPermissions'
import DataStorage from './DataStorage'
import AuditLog from './AuditLog'
import RadxSupport from './RadxSupport'
import './AdminSettings.css'

const Billing = lazy(() => import('../subscription/Billing'))
const AiSettings = lazy(() => import('../ai-assistant/AiSettings'))

export const SETTINGS_SECTIONS = ['School Profile', 'Common Setup', 'Users & Passwords', 'Roles & Permissions', 'Data & Storage', 'Subscription & Billing', 'Audit Log', 'Notifications', 'QR Attendance Passwords', 'AI Assistant Settings', 'RADX Support'] as const
export type SettingsSection = typeof SETTINGS_SECTIONS[number]

export type NoticeTone = 'success' | 'warning' | 'error' | 'info'
export type Notice = { id: string; tone: NoticeTone; title: string; body?: string; action?: { label: string; section: SettingsSection }; sticky?: boolean }
export type PushNotice = (notice: Omit<Notice, 'id'>) => void

const SECTION_INTRO: Record<string, { eyebrow: string; text: string }> = {
  'School Profile': { eyebrow: 'SCHOOL IDENTITY', text: 'Official school details, logo and protected identifiers.' },
  'Common Setup': { eyebrow: 'COMMON SETUP', text: 'People ID format, sign-in preferences and connectors (WhatsApp Business, SMS).' },
  'Users & Passwords': { eyebrow: 'USER ACCESS', text: 'Teacher and staff logins, app access and secure password resets.' },
  'Roles & Permissions': { eyebrow: 'ROLES & PERMISSIONS', text: 'Choose which app pages each role can open.' },
  'Data & Storage': { eyebrow: 'DATA & STORAGE', text: 'Actual file storage used by this school and available upgrades.' },
  'Subscription & Billing': { eyebrow: 'SUBSCRIPTION', text: 'Your plan, usage, payments and invoices.' },
  'Audit Log': { eyebrow: 'SECURITY & COMPLIANCE', text: 'Append-only record of administrative activity.' },
  'Notifications': { eyebrow: 'NOTIFICATIONS', text: 'Notification preferences for this school.' },
  'QR Attendance Passwords': { eyebrow: 'ATTENDANCE SECURITY', text: 'Teacher QR attendance passwords.' },
  'RADX Support': { eyebrow: 'RADX SUPPORT', text: 'Send requests to the RADX platform team and follow their replies.' },
  'AI Assistant Settings': { eyebrow: 'AI ASSISTANT', text: 'Set up Acadamix AI for this school: access, capabilities, documents, usage and health.' },
}

const ICONS = { success: CheckCircle2, warning: AlertTriangle, error: XCircle, info: Info }

export default function AdminSettings({ schoolId, schoolName, section, userRole, onNavigate, onOpenConnector, onOpenAssistant, people, session, pageOptions, roleDefaults, children }: {
  schoolId: string
  schoolName: string
  section: string
  userRole: string
  onNavigate: (section: SettingsSection) => void
  onOpenConnector?: (navChild: string) => void
  onOpenAssistant?: () => void
  people: PersonOption[]
  session: SessionSettingsProps
  pageOptions: PageOption[]
  roleDefaults: Record<string, string[]>
  children?: ReactNode
}) {
  const [tenant, setTenant] = useState<Tenant | null>(null)
  const [tenantError, setTenantError] = useState('')
  const [notices, setNotices] = useState<Notice[]>([])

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

  const intro = SECTION_INTRO[section] || SECTION_INTRO['School Profile']
  const allNotices = [...notices, ...standing.filter(item => !notices.some(n => n.title === item.title))]
  const shared = { schoolId, tenant, reloadTenant: loadTenant, pushNotice }

  let body: ReactNode
  if (tenantError && section !== 'Notifications' && section !== 'QR Attendance Passwords') body = <div className="ax-empty-state ax-error-state"><XCircle size={20} /><div><b>Settings could not load</b><p>{tenantError}</p></div></div>
  else if (section === 'School Profile') body = <SchoolProfile {...shared} />
  else if (section === 'Common Setup') body = <CommonSetup {...shared} session={session} onOpenConnector={onOpenConnector} />
  else if (section === 'Users & Passwords') body = <UsersPasswords {...shared} people={people} pageOptions={pageOptions} roleDefaults={effectiveDefaults} />
  else if (section === 'Roles & Permissions') body = <RolesPermissions {...shared} pageOptions={pageOptions} roleDefaults={roleDefaults} />
  else if (section === 'Data & Storage') body = <DataStorage {...shared} onNavigate={onNavigate} />
  else if (section === 'Subscription & Billing') body = <Suspense fallback={<div className="ax-card ax-skeleton">Loading your subscription…</div>}><Billing schoolId={schoolId} pushNotice={pushNotice} /></Suspense>
  else if (section === 'Audit Log') body = <AuditLog {...shared} />
  else if (section === 'RADX Support') body = <RadxSupport {...shared} />
  else if (section === 'AI Assistant Settings') body = <Suspense fallback={<div className="ax-card ax-skeleton">Loading AI settings…</div>}><AiSettings schoolId={schoolId} schoolName={tenant?.school_name || schoolName} pushNotice={pushNotice} onOpenAssistant={() => onOpenAssistant?.()} /></Suspense>
  else body = children

  return <div className="ax-settings">
    <header className="ax-settings-header">
      <div><span className="section-eyebrow">{intro.eyebrow}</span><p>{intro.text}</p></div>
      <span className="ax-admin-chip"><ShieldCheck size={14} /> Admin only · {tenant?.school_name || schoolName}</span>
    </header>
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
