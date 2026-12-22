import { supabase } from '../../lib/supabase'

export type ConnectionStatus = 'not_connected' | 'setup_required' | 'connecting' | 'dlt_verification_required' | 'connected' | 'connection_error' | 'connection_expired' | 'disconnected'
export type Category = 'admission' | 'attendance' | 'finance' | 'academic' | 'transport' | 'general'
export type ContentType = 'transactional' | 'service_implicit' | 'service_explicit' | 'promotional'
export type MessageStatus = 'queued' | 'processing' | 'submitted' | 'sent' | 'delivered' | 'failed' | 'cancelled'

export type Overview = {
  status: ConnectionStatus; status_detail: string | null; is_simulated: boolean
  provider: string | null; credential_hint: string | null; credentials_verified_at: string | null
  sender_header: string | null; sender_header_status: string | null
  principal_entity_id: string | null; principal_entity_name: string | null
  templates_total: number; templates_approved: number; automations_enabled: number
  balance: number | null; balance_checked_at: string | null; low_balance_threshold: number | null
  last_verified_at: string | null; activated_at: string | null; last_test_at: string | null; last_test_status: string | null
  webhook_token_hint: string | null; cost_per_sms: number | null; monthly_limit: number | null
  month: UsageRow | null
  totals: { submitted: number; delivered: number; failed: number; credits: number }
  pending: number
}
export type UsageRow = { month: string; queued: number; submitted: number; delivered: number; failed: number; cancelled: number; simulated: number; credits: number }
export type VariableSlot = { provider_var: string; source: string | null }
export type Template = {
  id: string; provider: string; provider_template_id: string; dlt_template_id: string | null; template_name: string; category: Category
  dlt_content_type: ContentType; language: string; body: string; variables: VariableSlot[]; sender_header_id: string | null
  approval_status: 'pending' | 'approved' | 'rejected' | 'inactive'; provider_status: string | null; provider_sender: string | null
  is_simulated: boolean; last_synced_at: string | null; sync_error: string | null
}
export type Header = { id: string; header: string; header_type: ContentType; dlt_header_id: string | null; status: 'pending' | 'active' | 'inactive'; is_simulated: boolean }
export type DltEntity = { principal_entity_name: string; principal_entity_id: string; telemarketer_name: string | null; telemarketer_id: string | null; consent_template_id: string | null; consent_notes: string | null }
export type Automation = { id: string; event_key: string; enabled: boolean; template_id: string | null; recipient_rule: RecipientRule; schedule: Record<string, number>; last_run_at: string | null; last_run_status: string | null; last_run_detail: string | null }
export type RecipientRule = 'primary_contact' | 'father' | 'mother' | 'guardian' | 'all_parents'
export type MessageLog = {
  id: string; event_key: string; category: string; template_name: string | null; sender_header: string | null; recipient_phone: string; recipient_name: string | null
  student_name: string | null; admission_number: string | null; standard_name: string | null; section_name: string | null; rendered_text: string | null
  status: MessageStatus; failure_reason: string | null; provider_message_id: string | null; is_simulated: boolean; queued_at: string; submitted_at: string | null
  delivered_at: string | null; failed_at: string | null; segments: number; credits: number | null
}
export type Consent = { id: string; phone: string; scope: 'all' | 'promotional'; status: 'opted_in' | 'opted_out'; source: string; notes: string | null; recorded_at: string }

export const STATUS_META: Record<ConnectionStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'idle' }> = {
  not_connected: { label: 'Not Connected', tone: 'idle' },
  setup_required: { label: 'Setup Required', tone: 'warn' },
  connecting: { label: 'Connecting', tone: 'warn' },
  dlt_verification_required: { label: 'DLT Verification Required', tone: 'warn' },
  connected: { label: 'Connected', tone: 'ok' },
  connection_error: { label: 'Connection Error', tone: 'bad' },
  connection_expired: { label: 'Connection Expired', tone: 'bad' },
  disconnected: { label: 'Disconnected', tone: 'idle' },
}

export const CATEGORY_LABEL: Record<Category | 'test', string> = {
  admission: 'Admission', attendance: 'Attendance', finance: 'Finance', academic: 'Academic', transport: 'Transport', general: 'General', test: 'Test SMS',
}
export const CONTENT_TYPE_LABEL: Record<ContentType, string> = {
  transactional: 'Transactional', service_implicit: 'Service (implicit)', service_explicit: 'Service (explicit consent)', promotional: 'Promotional',
}
export const RECIPIENT_LABEL: Record<RecipientRule, string> = {
  primary_contact: 'Primary contact (from admission)', father: 'Father', mother: 'Mother', guardian: 'Guardian', all_parents: 'All parent numbers',
}

export type EventDef = { key: string; category: Category; label: string; detail: string; kind: 'trigger' | 'scheduled' | 'manual'; schedule?: ('days_before' | 'send_hour' | 'repeat_every_days')[]; manualFields?: string[] }
export const EVENTS: EventDef[] = [
  { key: 'admission.application_received', category: 'admission', label: 'Admission application received', detail: 'Send manually to the selected students’ parents (no online application form exists yet).', kind: 'manual', manualFields: ['notice_title'] },
  { key: 'admission.confirmed', category: 'admission', label: 'Admission confirmed', detail: 'When a new student record is created in Admission.', kind: 'trigger' },
  { key: 'admission.number_generated', category: 'admission', label: 'Admission number generated', detail: 'When the student’s admission number is allotted.', kind: 'trigger' },
  { key: 'admission.document_reminder', category: 'admission', label: 'Required document reminder', detail: 'Send manually to a standard or section.', kind: 'manual', manualFields: ['notice_title', 'due_date'] },
  { key: 'attendance.absent', category: 'attendance', label: 'Student absent', detail: 'When a teacher marks a student ABSENT (one SMS per student per session).', kind: 'trigger' },
  { key: 'attendance.alert', category: 'attendance', label: 'Attendance alert', detail: 'Send manually, e.g. low attendance notices.', kind: 'manual', manualFields: ['notice_title'] },
  { key: 'finance.fee_due', category: 'finance', label: 'Fee due reminder', detail: 'Daily, the chosen days before a fee due date, to students who have not paid.', kind: 'scheduled', schedule: ['days_before', 'send_hour'] },
  { key: 'finance.fee_overdue', category: 'finance', label: 'Fee overdue reminder', detail: 'After the due date, repeated every chosen number of days while unpaid (up to 120 days).', kind: 'scheduled', schedule: ['repeat_every_days', 'send_hour'] },
  { key: 'finance.payment_confirmation', category: 'finance', label: 'Payment confirmation', detail: 'When a fee payment is recorded.', kind: 'trigger' },
  { key: 'finance.fee_receipt', category: 'finance', label: 'Fee receipt', detail: 'When a fee payment is recorded, with the receipt number.', kind: 'trigger' },
  { key: 'academic.exam_timetable', category: 'academic', label: 'Exam timetable', detail: 'When an exam schedule is published (one SMS per exam per student).', kind: 'trigger' },
  { key: 'academic.exam_reminder', category: 'academic', label: 'Exam reminder', detail: 'Daily, the chosen days before each published exam date.', kind: 'scheduled', schedule: ['days_before', 'send_hour'] },
  { key: 'academic.announcement', category: 'academic', label: 'Academic announcement', detail: 'Send manually.', kind: 'manual', manualFields: ['notice_title'] },
  { key: 'academic.results_available', category: 'academic', label: 'Results available', detail: 'Send manually when results are published.', kind: 'manual', manualFields: ['exam_name'] },
  { key: 'transport.route_update', category: 'transport', label: 'Bus route update', detail: 'When a route’s name, start or end point changes (students on that route).', kind: 'trigger' },
  { key: 'transport.schedule_change', category: 'transport', label: 'Transport schedule change', detail: 'Send manually.', kind: 'manual', manualFields: ['bus_route', 'event_date'] },
  { key: 'transport.alert', category: 'transport', label: 'Transport alert', detail: 'Send manually.', kind: 'manual', manualFields: ['notice_title'] },
  { key: 'general.circular', category: 'general', label: 'School circulars', detail: 'When an announcement with the SMS channel is published in Announcements.', kind: 'trigger' },
  { key: 'general.holiday', category: 'general', label: 'Holiday announcement', detail: 'Send manually.', kind: 'manual', manualFields: ['holiday_date'] },
  { key: 'general.emergency', category: 'general', label: 'Emergency notification', detail: 'Send manually.', kind: 'manual', manualFields: ['notice_title'] },
  { key: 'general.safety_alert', category: 'general', label: 'Campus safety alert', detail: 'To the staff groups chosen in Campus Safety, when a camera alert is raised. Never to parents.', kind: 'trigger' },
  { key: 'general.event_reminder', category: 'general', label: 'School event reminder', detail: 'Send manually.', kind: 'manual', manualFields: ['event_name', 'event_date'] },
]

export const SOURCES: { key: string; label: string; sample: string }[] = [
  { key: 'student_name', label: 'Student name', sample: 'Ravi Kumar' },
  { key: 'parent_name', label: 'Parent name', sample: 'Lakshmi' },
  { key: 'admission_number', label: 'Admission number', sample: 'ADM-ALPHA-00012' },
  { key: 'school_name', label: 'School name', sample: 'Alpha School' },
  { key: 'standard', label: 'Standard', sample: '5' },
  { key: 'section', label: 'Section', sample: 'A' },
  { key: 'attendance_date', label: 'Attendance date', sample: '15-Dec-2026' },
  { key: 'fee_name', label: 'Fee name', sample: 'Term 2' },
  { key: 'fee_amount', label: 'Fee amount', sample: 'Rs.4500.00' },
  { key: 'due_date', label: 'Due date', sample: '20-Dec-2026' },
  { key: 'receipt_number', label: 'Receipt number', sample: 'RC-0077' },
  { key: 'paid_amount', label: 'Paid amount', sample: 'Rs.1200.00' },
  { key: 'payment_date', label: 'Payment date', sample: '15-Dec-2026' },
  { key: 'exam_name', label: 'Exam name', sample: 'Half Yearly' },
  { key: 'exam_date', label: 'Exam date', sample: '05-Jan-2027' },
  { key: 'bus_route', label: 'Bus route', sample: 'Route 4' },
  { key: 'notice_title', label: 'Notice title', sample: 'Annual Day' },
  { key: 'holiday_date', label: 'Holiday date', sample: '25-Dec-2026' },
  { key: 'event_name', label: 'Event name', sample: 'Sports Day' },
  { key: 'event_date', label: 'Event date', sample: '10-Jan-2027' },
  { key: 'custom_text', label: 'Custom text (max 30 chars)', sample: 'Bring ID card' },
]
export const SOURCE_LABEL = Object.fromEntries(SOURCES.map(s => [s.key, s.label])) as Record<string, string>
export const sampleContext = () => Object.fromEntries(SOURCES.map(s => [s.key, s.sample])) as Record<string, string>

/** Client-side mirror of private.sms_render for instant previews (server re-renders before sending). */
export function renderPreview(body: string, values: string[]): string {
  let i = 0
  return body.replace(/\{#var#\}/g, () => (values[i++] ?? '').replace(/[\r\n]+/g, ' ').slice(0, 30))
}
export const varCount = (body: string) => (body.match(/\{#var#\}/g) || []).length

export function readableError(error: unknown): string {
  const message = (error as { message?: string })?.message || String(error || '')
  if (/Failed to fetch|NetworkError/i.test(message)) return 'Network error. Check your connection and try again.'
  if (/permission denied|42501/i.test(message)) return 'Only the school Admin can manage SMS settings.'
  return message.replace(/^.*?ERROR:\s*/, '').slice(0, 300) || 'Something went wrong.'
}

/** Calls the sms-connector Edge Function with the signed-in Admin's session. */
export async function connector<T = Record<string, unknown>>(schoolId: string, action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sms-connector', { body: { action, school_id: schoolId, ...payload } })
  if (error) {
    let detail = ''
    try { detail = (await (error as { context?: Response }).context?.json())?.error || '' } catch { /* body not JSON */ }
    throw new Error(detail || readableError(error))
  }
  return data as T
}

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(readableError(error))
  return data as T
}

export const fmtDateTime = (value: string | null | undefined) => value ? new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
export const fmtNumber = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-IN')
export const fmtMoney = (n: number | null | undefined) => n === null || n === undefined ? '—' : '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
