import { supabase } from '../../lib/supabase'

export type Tenant = {
  school_id: string
  school_name: string
  admin_email: string
  registration_number: string | null
  school_short_name: string | null
  school_logo_path: string | null
  address_line_1: string | null
  address_line_2: string | null
  pincode: string | null
  city_town: string | null
  state: string | null
  school_started_year: number | null
  contact_phone?: string | null
  plan_code: string | null
  plan_status: string
  plan_selected_at: string | null
  trial_started_at: string | null
  trial_ends_at: string | null
  subscription_started_at: string | null
  subscription_ends_at: string | null
  storage_extra_bytes: number
  created_at: string
}

export type RegistrationRequest = {
  id: string
  request_token: string
  current_registration_number: string | null
  requested_registration_number: string
  reason: string
  attachments: { name: string; path: string; size: number; mime_type: string }[]
  status: 'submitted' | 'under_review' | 'approved' | 'rejected' | 'withdrawn'
  reviewer_note: string | null
  created_at: string
  reviewed_at: string | null
}

export type PeopleCategory = 'student' | 'teacher' | 'staff' | 'driver_cleaner'
export type IdSequence = { category: PeopleCategory; prefix: string; next_value: number }

export type PlanCatalog = {
  plan_code: string
  display_name: string
  description: string | null
  price_inr: number | null
  billing_period: string | null
  trial_days: number | null
  storage_limit_bytes: number | null
  user_limit: number | null
  features: string[]
  restricted_after_expiry: string[]
  sort_order: number
}

export type StoragePackage = {
  id: string
  package_code: string
  display_name: string
  extra_bytes: number
  price_inr: number
  billing_period: string
}

export type SubscriptionRequest = {
  id: string
  request_token: string
  request_type: 'storage_upgrade' | 'plan_change'
  storage_package_id: string | null
  requested_plan_code: string | null
  extra_bytes: number | null
  quoted_price_inr: number | null
  billing_period: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  created_at: string
}

export type StorageUsageRow = { category: string; used_bytes: number; file_count: number }

export type RoleAccount = {
  id: string
  email: string
  role: string
  allowed_pages: string[]
  status: 'active' | 'suspended'
  person_id: string | null
  must_change_password: boolean
  password_changed_at: string | null
  password_reset_status: string
  password_reset_at: string | null
  created_at: string
}

export type AuditRow = {
  id: number
  actor_email: string | null
  action: string
  module: string | null
  entity_type: string
  entity_id: string | null
  details: Record<string, unknown>
  result: 'success' | 'failure' | 'pending'
  request_token: string | null
  created_at: string
}

/** Turns a Postgres / PostgREST error into a readable sentence; flags a missing migration. */
export function readableError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : String(error)
  if (/does not exist|schema cache|Could not find the (function|table)|column .* does not exist/i.test(message)) {
    return 'The Settings backend update has not been applied to this database yet. Ask the Acadamix team to apply it.'
  }
  return message.replace(/^.*?ERROR:\s*/, '')
}

export const formatBytes = (bytes: number | null | undefined) => {
  if (bytes === null || bytes === undefined) return '—'
  if (bytes >= 1024 ** 4) return (bytes / 1024 ** 4).toFixed(2) + ' TB'
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GB'
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MB'
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return bytes + ' B'
}

export const formatDate = (value: string | null | undefined, withTime = false) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('en-IN', withTime
    ? { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }
    : { day: '2-digit', month: 'long', year: 'numeric' })
}

export const formatInr = (value: number | null | undefined) =>
  value === null || value === undefined ? 'Not configured' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value)

export const billingLabel = (value: string | null | undefined) =>
  ({ one_time: 'One-time', monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Half-yearly', yearly: 'Yearly' } as Record<string, string>)[value || ''] || 'Not configured'

export const logoPublicUrl = (path: string | null) =>
  path ? supabase.storage.from('school-branding').getPublicUrl(path).data.publicUrl : null

export const formatPeopleId = (prefix: string, shortName: string, value: number) =>
  prefix + (shortName ? '-' + shortName : '') + '-' + (String(value).length > 5 ? String(value) : String(value).padStart(5, '0'))

/** Plan state derived only from stored dates; nothing is invented. */
export function planState(tenant: Tenant, now = new Date()) {
  const trialEnd = tenant.trial_ends_at ? new Date(tenant.trial_ends_at) : null
  const subEnd = tenant.subscription_ends_at ? new Date(tenant.subscription_ends_at) : null
  const isTrial = tenant.plan_status === 'trial' || (tenant.plan_status === 'expired' && !!tenant.trial_started_at && !tenant.subscription_started_at)
  const end = isTrial ? trialEnd : subEnd
  const msLeft = end ? end.getTime() - now.getTime() : null
  const daysLeft = msLeft === null ? null : Math.ceil(msLeft / 86400000)
  const expired = tenant.plan_status === 'expired' || (msLeft !== null && msLeft <= 0)
  const label = expired ? (isTrial ? 'Trial expired' : 'Expired')
    : isTrial ? 'Free trial'
    : tenant.plan_status === 'active' ? 'Active'
    : tenant.plan_status === 'pending_payment' ? 'Awaiting payment'
    : tenant.plan_status === 'setup_pending' ? 'Setup pending' : tenant.plan_status
  return { isTrial, end, msLeft, daysLeft, expired, label }
}

export async function callPasswordFunction<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('manage-school-user-password', { body })
  if (error) {
    let detail = ''
    try { const ctx = (error as { context?: Response }).context; if (ctx) detail = (await ctx.json())?.error || '' } catch { /* ignore */ }
    if (!detail && /not found|404|Failed to send/i.test(error.message)) detail = 'The password service is not deployed yet. Ask the Acadamix team to deploy it.'
    throw new Error(detail || error.message)
  }
  if (!data?.success) throw new Error(data?.error || 'The request failed.')
  return data as T
}
