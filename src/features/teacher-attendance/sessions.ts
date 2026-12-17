// Attendance sessions. Every standard takes Morning and Afternoon; a standard
// marked "special classes" (Settings > QR Attendance) also takes Special morning
// and Special evening. Codes match the DB check on school_attendance_sessions.

export type SessionCode = 'SPECIAL_MORNING' | 'MORNING' | 'AFTERNOON' | 'SPECIAL_EVENING'

export const SESSION_ORDER: SessionCode[] = ['SPECIAL_MORNING', 'MORNING', 'AFTERNOON', 'SPECIAL_EVENING']
export const REGULAR_SESSIONS: SessionCode[] = ['MORNING', 'AFTERNOON']

export const SESSION_LABEL: Record<SessionCode, string> = {
  SPECIAL_MORNING: 'Special morning',
  MORNING: 'Morning',
  AFTERNOON: 'Afternoon',
  SPECIAL_EVENING: 'Special evening',
}

export const sessionLabel = (code: string) => SESSION_LABEL[code as SessionCode] || code

export const sessionsFor = (specialClasses: boolean): SessionCode[] => specialClasses ? SESSION_ORDER : REGULAR_SESSIONS

/** Suggest the session that matches the time of day, limited to the sessions the standard has. */
export function suggestSession(available: SessionCode[], now = new Date()): SessionCode {
  const minutes = now.getHours() * 60 + now.getMinutes()
  const byTime: SessionCode = minutes < 8 * 60 ? 'SPECIAL_MORNING' : minutes < 12 * 60 ? 'MORNING' : minutes < 16 * 60 ? 'AFTERNOON' : 'SPECIAL_EVENING'
  if (available.includes(byTime)) return byTime
  if (byTime === 'SPECIAL_MORNING' && available.includes('MORNING')) return 'MORNING'
  if (byTime === 'SPECIAL_EVENING' && available.includes('AFTERNOON')) return 'AFTERNOON'
  return available[0] || 'MORNING'
}

export const localDate = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')

/** Pull a classroom QR token out of whatever the camera or the teacher gave us (full link or bare token). */
export function extractQrToken(raw: string): string {
  const value = raw.trim()
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.searchParams.get('token')?.trim() || ''
  } catch {
    return value
  }
}
