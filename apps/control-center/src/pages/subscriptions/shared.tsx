import { useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { fmtBytes, fmtInr, fmtNum } from '../../lib/format'
import { ActionDialog, Badge } from '../../components/ui'

export const INTERVALS = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['yearly', 'Yearly'], ['custom', 'Custom']] as const
export const intervalLabel = (v: unknown) => INTERVALS.find(([k]) => k === v)?.[1] ?? '—'
export const money = (paise: unknown) => (paise === null || paise === undefined ? '—' : fmtInr(Number(paise) / 100))
/** "1,499.50" to 149950. Undefined when it is not a valid amount, null when empty. */
export function toPaise(text: string): number | null | undefined {
  const t = text.replace(/[,₹\s]/g, ''); if (!t) return null
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(t); if (!m) return undefined
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}
export const fromPaise = (p: unknown) => (p === null || p === undefined ? '' : String(Number(p) / 100))
export const GB = 1073741824
export const fmtLimit = (unit: string, v: unknown, unlimited?: boolean) => (unlimited ? 'Unlimited' : v === null || v === undefined ? 'Not set' : unit === 'bytes' ? fmtBytes(v) : fmtNum(v))
/** End of the chosen day, India time. */
export const endOfDay = (d: string) => (d ? `${d}T23:59:59+05:30` : null)
export const isoDay = (s: unknown) => (s ? new Date(new Date(String(s)).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : '')

const LABEL: Record<string, string> = { grace_period: 'Grace period', cancellation_scheduled: 'Ends at renewal', payment_pending: 'Awaiting payment', past_due: 'Past due', published: 'Published', draft: 'Draft', archived: 'Archived', scheduled: 'Scheduled', ended: 'Ended' }
const TONE: Record<string, string> = { grace_period: 'high', cancellation_scheduled: 'high', payment_pending: 'pending', past_due: 'high', cancelled: 'disabled', published: 'active', draft: 'disabled', archived: 'disabled', scheduled: 'new', ended: 'high', paid: 'active', created: 'new', superseded: 'disabled', review: 'high' }
export const SubBadge = ({ value }: { value: string }) => <Badge value={TONE[value] ?? value} label={LABEL[value] ?? value.replace(/_/g, ' ')} />
export const ENFORCEMENT: Record<string, { label: string; hint: string; tone: string }> = {
  server: { label: 'Server enforced', hint: 'The database refuses the operation without this feature.', tone: 'active' },
  screen: { label: 'Screen lock', hint: 'The page is locked in the app. The data behind it is the school’s own.', tone: 'new' },
  service: { label: 'Service promise', hint: 'Delivered by the RADX team, not by software.', tone: 'disabled' },
  planned: { label: 'Not in the app yet', hint: 'Schools see it as “coming later”. Do not sell it as available.', tone: 'high' },
}
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{error ? <small className="text-bad">{error}</small> : hint && <small className="muted">{hint}</small>}</label>
}
export function MoneyInput({ value, onChange, disabled, label }: { value: number | null; onChange: (v: number | null) => void; disabled?: boolean; label: string }) {
  const [text, setText] = useState(fromPaise(value)); const parsed = toPaise(text)
  if (parsed !== undefined && parsed !== value) setTimeout(() => setText(fromPaise(value)), 0)
  return <span className="money-input"><i>₹</i><input inputMode="decimal" aria-label={label} aria-invalid={parsed === undefined} disabled={disabled} value={text}
    onChange={(e) => { setText(e.target.value); const p = toPaise(e.target.value); if (p !== undefined) onChange(p) }} onBlur={() => parsed === undefined && setText(fromPaise(value))} placeholder="Not set" /></span>
}
export type Ask = { title: string; description?: ReactNode; confirmLabel: string; danger?: boolean; confirmText?: string; run: (reason: string) => Promise<unknown>; body?: ReactNode }
/** One confirmation dialog per page: every write needs a reason, which is stored in the audit trail. */
export function useAsk() {
  const [ask, setAsk] = useState<Ask | null>(null)
  const dialog = ask && <ActionDialog title={ask.title} description={ask.description} confirmLabel={ask.confirmLabel} danger={ask.danger} confirmText={ask.confirmText} onClose={() => setAsk(null)} onConfirm={ask.run}>{ask.body}</ActionDialog>
  return [setAsk, dialog] as const
}
export const planAction = (action: string, params: Record<string, unknown>, reason: string) => api('subscriptions.plan', { p_action: action, p_params: params, p_reason: reason })
export const addonAction = (action: string, params: Record<string, unknown>, reason: string) => api('subscriptions.addon', { p_action: action, p_params: params, p_reason: reason })
export const schoolAction = (school: string, action: string, params: Record<string, unknown>, reason: string) => api('subscriptions.school_action', { p_school_id: school, p_action: action, p_params: params, p_reason: reason })
export const toast = (title: string) => window.dispatchEvent(new CustomEvent('radx:toast', { detail: { title, priority: 'low' } }))
