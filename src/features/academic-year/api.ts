import { supabase } from '../../lib/supabase'

export type YearStatus = 'upcoming' | 'active' | 'closing' | 'archived'
export type Year = { id: string; name: string; starts_on: string; ends_on: string; notice_days: number; status: YearStatus; settings: { section_rule?: 'same' | 'even' | 'manual'; progression?: Record<string, string>; exam?: string | null; reviewed?: Record<string, string> }; closing_started_at: string | null; records_confirmed_at: string | null; activated_at: string | null; archived_at: string | null; archived_by: string | null; students: number }
export type Check = { item: string; label: string; total: number; count: number; issues: { text: string; count: number; examples: string[] | null }[]; accepted: { reason: string; at: string; by: string } | null }
export type Status = 'pending' | 'promoted' | 'retained' | 'completed' | 'group_pending' | 'group_submitted' | 'group_review' | 'group_approved' | 'waitlisted' | 'rejected' | 'transferred' | 'inactive'
export type Tone = 'grey' | 'green' | 'amber' | 'red' | 'blue'
export const STATUS: Record<Status, [string, Tone]> = {
  pending: ['Pending Promotion', 'grey'], promoted: ['Promoted', 'green'], retained: ['Retained', 'amber'], completed: ['Completed School', 'green'], group_pending: ['Group Selection Pending', 'grey'], group_submitted: ['Group Selection Submitted', 'blue'],
  group_review: ['Group Approval Pending', 'amber'], group_approved: ['Group Approved', 'green'], waitlisted: ['Waitlisted', 'amber'], rejected: ['Selection Rejected', 'red'], transferred: ['Transferred / TC', 'red'], inactive: ['Inactive', 'red'],
}
export type Backup = { id: string; year: string; version: number; status: 'building' | 'uploading' | 'verified' | 'failed'; with_files: boolean; size: number | null; parts: number | null; records: number; files: number | null; sha256: string | null; checks: { key: string; label: string; ok: boolean; detail: string }[] | null; copy: { store: string; ok: boolean; parts: number[]; at: string } | null; created_at: string; created_by: string; verified_at: string | null; key_saved: boolean; error: string | null }
export type BackupState = { state: 'none' | 'key' | 'stale' | 'ready'; text: string; last: Backup | null }
export type Overview = {
  today: string; year: Year | null; next: Year | null; closing_due: boolean; can_start: boolean; days_left: number; students: number; teachers: number; standards: number; sections: number; archived: { name: string; at: string }[]
  checklist: { total: number; open: number; missing: number }; backup: BackupState; promotion: { total: number; open: number; decided: number; normal: number; groups: number; counts: Partial<Record<Status, number>> }; setup: { done: number; total: number }; waiting_groups: number; leavers: number; blockers: { key: string; text: string; stale?: boolean }[]
}
export type Current = { name: string | null; starts_on: string | null; ends_on: string | null; status: YearStatus | null; next: string | null; archived: string[]; closing_due: boolean; days_left: number | null }

/** Sensitive steps ask for the password again. The module registers its password window here; a step then simply continues after it. */
let ask: (() => Promise<boolean>) | null = null
export const usePasswordWindow = (open: (() => Promise<boolean>) | null) => { ask = open }
export const STOPPED = 'Nothing was changed, because the password was not entered.'

const plain = (m: string) => /fetch|network|load failed/i.test(m) ? 'The server could not be reached. Check the connection and try again.' : m
export class ApiError extends Error { constructor(message: string, public hint?: string) { super(message) } }
export async function call<T = void>(schoolId: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  for (let turn = 0; ; turn++) {
    const { data, error } = await supabase.rpc('academic_year_' + name, { p_school_id: schoolId, ...args })
    if (!error) return data as T
    if (error.hint !== 'REAUTH' || turn || !ask) throw new ApiError(plain(error.message), error.hint)
    if (!await ask()) throw new ApiError(STOPPED)
  }
}
/** The service that moves encrypted parts. */
export async function archive<T>(schoolId: string, action: string, body: Record<string, unknown> = {}): Promise<T> {
  for (let turn = 0; ; turn++) {
    const { data, error } = await supabase.functions.invoke('academic-archive', { body: { action, school_id: schoolId, ...body } })
    if (!error) return data as T
    const said = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string; hint?: string } | null
    if (said?.hint !== 'REAUTH' || turn || !ask) throw new ApiError(said?.error || 'The backup store could not be reached. Try again.', said?.hint)
    if (!await ask()) throw new ApiError(STOPPED)
  }
}

/** Which year the app works in. null while the school has not set one up, or when this database does not know the module yet. */
export async function currentYear(schoolId: string): Promise<Current | null> {
  const { data, error } = await supabase.rpc('academic_year_current', { p_school_id: schoolId })
  return error ? null : data as Current
}
export const yearFrom = (d = new Date()) => { const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return y + '-' + String(y + 1).slice(-2) }
export const longYear = (name: string) => name.replace(/^(\d{2})(\d{2})-(\d{2})$/, '$1$2–$1$3')
