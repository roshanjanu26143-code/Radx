/** What RADX offers this phone. replace: the version it runs was taken back, so it changes without a question at a quiet moment. */
export type Offer = { version: string; title: string; summary: string; notes: { category: string; body: string }[]; type: 'optional' | 'recommended' | 'critical'; required_by: string | null; replace: boolean; size: number }
/** What the user answered. It counts for this version, type and deadline only: when one of them changes, the notice comes back. */
export type Memory = { for: string; until: number | null } // null: not again

const HOUR = 3600_000
export const about = (o: Offer) => [o.version, o.type, o.required_by ?? ''].join(' ')
export const overdue = (o: Offer, now: number) => o.type === 'critical' && Date.parse(o.required_by ?? '') <= now
/** 'must': only the update is left. After a failed try the app stays usable until the next reminder, whatever the deadline says. */
export function notice(o: Offer | null, m: Memory | null, now: number): 'none' | 'ask' | 'must' {
  if (!o || o.replace) return 'none'
  const answered = m?.for === about(o) && (m.until === null || m.until > now)
  return answered ? 'none' : overdue(o, now) ? 'must' : 'ask'
}
/** Remind me later: 3 days for an optional update, a day for a recommended one, 4 hours for a critical one but never past its deadline. */
export function later(o: Offer, now: number): Memory {
  const wait = now + (o.type === 'optional' ? 72 : o.type === 'recommended' ? 24 : 4) * HOUR, end = Date.parse(o.required_by ?? '')
  return { for: about(o), until: o.type === 'critical' && end > now ? Math.min(wait, end) : wait }
}
export const never = (o: Offer): Memory => ({ for: about(o), until: null })
/** After a failed try: an hour of rest. */
export const rest = (o: Offer, now: number): Memory => ({ for: about(o), until: now + HOUR })
