import { supabase } from '../../lib/supabase'

export type ConnectionStatus = 'not_connected' | 'connecting' | 'verification_required' | 'connected' | 'expired' | 'error' | 'disconnected'

export type Connection = {
  id: string; school_id: string; status: ConnectionStatus; automation_active: boolean
  consent_mode: 'admission_consent' | 'explicit_opt_in'; currency: string; rate_card: Record<string, number>
  business_account_id: string | null; phone_number_id: string | null
  connected_at: string | null; last_verified_at: string | null; last_verification_result: string | null
  test_message_sent_at: string | null; test_message_status: string | null; activated_at: string | null; disconnected_at: string | null
  last_error_code: string | null; last_error_message: string | null; onboarding_started_at: string | null
}
export type BusinessAccount = { id: string; waba_id: string; business_id: string | null; name: string | null; currency: string | null; subscribed_at: string | null }
export type PhoneNumber = { id: string; phone_number_id: string; display_phone_number: string | null; verified_name: string | null; code_verification_status: string | null; quality_rating: string | null; name_status: string | null; registered_at: string | null }
export type Template = {
  id: string; name: string; language: string; category: string; status: string; parameter_format: 'NAMED' | 'POSITIONAL'
  body_text: string | null; variables: string[]; header_variables: string[]; components: any[]; rejected_reason: string | null
  source: string; last_synced_at: string | null; quality_score: string | null
}
export type Automation = {
  id: string; event_key: string; enabled: boolean; template_id: string | null; variable_map: Record<string, string>
  recipient_rule: 'primary' | 'all_parents'; settings: { days_before?: number }; last_triggered_at: string | null; last_status: string | null; last_error: string | null
}
export type MessageLog = {
  id: string; queue_id: string | null; wamid: string | null; event_key: string | null; module: string | null; recipient_phone: string; recipient_name: string | null
  student_person_id: string | null; student_name: string | null; template_name: string | null; template_category: string | null; status: string
  attempts: number; queued_at: string; sent_at: string | null; delivered_at: string | null; read_at: string | null; failed_at: string | null
  failure_code: string | null; failure_reason: string | null; pricing_category: string | null; billable: boolean | null; estimated_cost: number | null; is_test: boolean
}
export type Usage = { usage_month: string; pricing_category: string; sent_count: number; delivered_count: number; read_count: number; failed_count: number; billable_count: number; estimated_cost: number; currency: string }
export type Consent = { id: string; phone: string; status: 'opted_in' | 'opted_out'; source: string; student_person_id: string | null; note: string | null; recorded_at: string }

export const STATUS_META: Record<ConnectionStatus, { label: string; tone: 'muted' | 'info' | 'warning' | 'success' | 'danger'; help: string }> = {
  not_connected: { label: 'Not Connected', tone: 'muted', help: 'Connect your school\'s own WhatsApp Business number to start.' },
  connecting: { label: 'Connecting', tone: 'info', help: 'Finish the Meta window to complete the connection.' },
  verification_required: { label: 'Verification Required', tone: 'warning', help: 'Meta still needs to verify the phone number or registration did not finish.' },
  connected: { label: 'Connected', tone: 'success', help: 'Verified by the Acadamix server with Meta.' },
  expired: { label: 'Connection Expired', tone: 'danger', help: 'Meta authorization expired or was removed. Reconnect to resume messages; queued messages are kept.' },
  error: { label: 'Connection Error', tone: 'danger', help: 'Something went wrong with Meta. See the error below and reconnect.' },
  disconnected: { label: 'Disconnected', tone: 'muted', help: 'WhatsApp Business was disconnected. Credentials were deleted.' },
}

export const MESSAGE_STATUSES = ['queued', 'processing', 'sent', 'delivered', 'read', 'failed', 'cancelled'] as const

/** Acadamix fields a template variable can be mapped to. */
export const ACADAMIX_FIELDS: { key: string; label: string; sample: string }[] = [
  { key: 'student_name', label: 'Student name', sample: 'Asha Kumar' },
  { key: 'parent_name', label: 'Parent name', sample: 'Ravi Kumar' },
  { key: 'admission_number', label: 'Admission number', sample: 'ADM-RDX-00042' },
  { key: 'school_name', label: 'School name', sample: 'Your school' },
  { key: 'standard', label: 'Standard', sample: '5' },
  { key: 'section', label: 'Section', sample: 'A' },
  { key: 'date', label: 'Date (event / today)', sample: '15 Dec 2026' },
  { key: 'attendance_date', label: 'Attendance date', sample: '15 Dec 2026' },
  { key: 'session', label: 'Attendance session', sample: 'FN' },
  { key: 'amount', label: 'Amount (₹)', sample: '12,500.00' },
  { key: 'fee_name', label: 'Fee name', sample: 'Term 2 tuition' },
  { key: 'due_date', label: 'Due date', sample: '20 Dec 2026' },
  { key: 'receipt_number', label: 'Receipt number', sample: 'RCPT-1042' },
  { key: 'payment_date', label: 'Payment date', sample: '15 Dec 2026' },
  { key: 'payment_method', label: 'Payment method', sample: 'UPI' },
  { key: 'exam_name', label: 'Exam name', sample: 'Term 1' },
  { key: 'exam_date', label: 'Exam (first) date', sample: '20 Dec 2026' },
  { key: 'exam_end_date', label: 'Exam last date', sample: '24 Dec 2026' },
  { key: 'route_name', label: 'Bus route', sample: 'Route 3 - Anna Nagar' },
  { key: 'bus_number', label: 'Bus number', sample: 'TN 01 AB 1234' },
  { key: 'pickup_stop', label: 'Pickup stop', sample: 'Main Gate' },
  { key: 'route_status', label: 'Route status', sample: 'active' },
  { key: 'title', label: 'Announcement title', sample: 'Annual Day' },
  { key: 'body', label: 'Announcement text', sample: 'Annual Day is on Friday at 5 PM.' },
]
export const SAMPLE_VALUES: Record<string, string> = Object.fromEntries(ACADAMIX_FIELDS.map(f => [f.key, f.sample]))

export type EventDef = { key: string; module: 'Admission' | 'Attendance' | 'Finance' | 'Academic' | 'Transport' | 'General'; label: string; trigger: string; fields: string[]; available: boolean; scheduled?: boolean }
export const EVENTS: EventDef[] = [
  { key: 'admission_received', module: 'Admission', label: 'Admission application received', trigger: 'Needs an online admission application module. Acadamix creates students directly today, so this automation has no source yet.', fields: ['student_name', 'parent_name'], available: false },
  { key: 'admission_confirmed', module: 'Admission', label: 'Admission confirmation', trigger: 'When a student is created in Admission → Create Student.', fields: ['student_name', 'parent_name', 'admission_number', 'standard', 'section', 'school_name'], available: true },
  { key: 'student_absent', module: 'Attendance', label: 'Student absent', trigger: 'When a teacher marks a student ABSENT (once per student per session).', fields: ['student_name', 'parent_name', 'attendance_date', 'session', 'school_name'], available: true },
  { key: 'fee_due_reminder', module: 'Finance', label: 'Fee due reminder', trigger: 'Daily at 9:00 AM IST, N days before a fee due date, only if a balance is unpaid.', fields: ['student_name', 'parent_name', 'fee_name', 'amount', 'due_date'], available: true, scheduled: true },
  { key: 'fee_pending', module: 'Finance', label: 'Pending fee notification', trigger: 'Daily check; at most once a week per overdue unpaid fee.', fields: ['student_name', 'parent_name', 'fee_name', 'amount', 'due_date'], available: true, scheduled: true },
  { key: 'payment_confirmation', module: 'Finance', label: 'Payment confirmation', trigger: 'When a fee payment is recorded.', fields: ['student_name', 'parent_name', 'amount', 'payment_date', 'payment_method', 'fee_name'], available: true },
  { key: 'payment_receipt', module: 'Finance', label: 'Payment receipt', trigger: 'When a fee payment is recorded (receipt number).', fields: ['student_name', 'parent_name', 'amount', 'receipt_number', 'payment_date'], available: true },
  { key: 'exam_schedule', module: 'Academic', label: 'Examination schedule', trigger: 'When an exam schedule is published (one message per exam, not per subject).', fields: ['student_name', 'parent_name', 'exam_name', 'exam_date', 'exam_end_date', 'standard'], available: true },
  { key: 'exam_reminder', module: 'Academic', label: 'Examination reminder', trigger: 'Daily at 9:00 AM IST, the day before the first paper.', fields: ['student_name', 'parent_name', 'exam_name', 'exam_date'], available: true, scheduled: true },
  { key: 'academic_notice', module: 'Academic', label: 'Important academic notification', trigger: 'Announcements whose title mentions exam, result, marks, syllabus or academic.', fields: ['student_name', 'parent_name', 'title', 'body'], available: true },
  { key: 'route_change', module: 'Transport', label: 'Bus route change', trigger: 'When a route name, start/end point or active status is edited.', fields: ['student_name', 'parent_name', 'route_name', 'route_status'], available: true },
  { key: 'transport_announcement', module: 'Transport', label: 'Transport announcement', trigger: 'Announcements whose title mentions bus, van, transport, route, pickup or drop.', fields: ['student_name', 'parent_name', 'title', 'body'], available: true },
  { key: 'transport_update', module: 'Transport', label: 'Important transport update', trigger: 'When a student\'s bus, route or pickup stop allotment changes.', fields: ['student_name', 'parent_name', 'route_name', 'bus_number', 'pickup_stop'], available: true },
  { key: 'school_circular', module: 'General', label: 'School circular', trigger: 'When an announcement of type Circular is published with WhatsApp selected.', fields: ['student_name', 'parent_name', 'title', 'body'], available: true },
  { key: 'holiday_announcement', module: 'General', label: 'Holiday announcement', trigger: 'Announcements whose title mentions holiday or vacation.', fields: ['student_name', 'parent_name', 'title', 'body'], available: true },
  { key: 'important_notice', module: 'General', label: 'Important school notification', trigger: 'Any other announcement published with WhatsApp selected.', fields: ['student_name', 'parent_name', 'title', 'body'], available: true },
]

export const MODULE_ORDER = ['Admission', 'Attendance', 'Finance', 'Academic', 'Transport', 'General'] as const

export const LANGUAGES: { code: string; label: string }[] = [
  { code: 'en', label: 'English' }, { code: 'en_US', label: 'English (US)' }, { code: 'en_GB', label: 'English (UK)' },
  { code: 'hi', label: 'Hindi' }, { code: 'ta', label: 'Tamil' }, { code: 'te', label: 'Telugu' }, { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' }, { code: 'mr', label: 'Marathi' }, { code: 'bn', label: 'Bengali' }, { code: 'gu', label: 'Gujarati' },
  { code: 'pa', label: 'Punjabi' }, { code: 'ur', label: 'Urdu' },
]

/** Calls the Admin-only Edge Function. The server re-checks that the signed-in user is this school's Admin. */
export async function waAction<T = any>(schoolId: string, action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('whatsapp-onboarding', { body: { ...payload, action, school_id: schoolId } })
  if (error) {
    let message = error.message
    const ctx = (error as any).context
    if (ctx && typeof ctx.json === 'function') { try { const b = await ctx.json(); if (b?.error) message = b.error } catch { /* keep message */ } }
    throw new Error(message || 'WhatsApp request failed')
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

export function renderTemplate(text: string | null | undefined, values: Record<string, string>) {
  return (text || '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, v) => values[v] ?? `{{${v}}}`)
}

export function templateBody(t: Template | undefined | null) {
  if (!t) return ''
  return t.body_text || (t.components || []).find((c: any) => String(c.type).toUpperCase() === 'BODY')?.text || ''
}
export function templateHeader(t: Template | undefined | null) {
  const h = (t?.components || []).find((c: any) => String(c.type).toUpperCase() === 'HEADER' && String(c.format || 'TEXT').toUpperCase() === 'TEXT')
  return h?.text || ''
}

export const fmtDateTime = (v: string | null | undefined) => v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
export const fmtMoney = (v: number, currency = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(v || 0)
