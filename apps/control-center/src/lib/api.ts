import { supabase, SUPABASE_URL } from './supabase'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const ENDPOINT = `${SUPABASE_URL}/functions/v1/platform-admin`

/** Calls the protected platform-admin Edge Function. Every call is authorised server-side. */
export async function api<T = any>(action: string, params: Record<string, unknown> = {}, opts: { anonymous?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (!opts.anonymous) {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) throw new ApiError(401, 'not_signed_in', 'Sign in to continue.')
    headers.Authorization = `Bearer ${token}`
  }
  let res: Response
  try {
    res = await fetch(ENDPOINT, { method: 'POST', headers, body: JSON.stringify({ action, params }) })
  } catch {
    throw new ApiError(0, 'network', 'Could not reach the RADX platform API. Check your connection.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new ApiError(res.status, body.error ?? 'error', body.message ?? 'Request failed.')
    if (['invalid_session', 'session_expired', 'session_revoked', 'admin_suspended', 'not_platform_admin', 'ip_not_allowed'].includes(err.code)) {
      window.dispatchEvent(new CustomEvent('radx:session-ended', { detail: err }))
    }
    throw err
  }
  return (body.data ?? body) as T
}
