export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const SESSION_ENDED = ['invalid_session', 'session_expired', 'session_revoked', 'admin_suspended', 'not_platform_admin', 'ip_not_allowed']

/**
 * Calls the Control Center's same-origin server proxy (/api/rpc). The session lives in HttpOnly cookies that this code
 * cannot read; the proxy attaches it and the platform-admin Edge Function authorises every call server-side.
 */
export async function api<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api/rpc', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-RADX-Request': '1' },
      body: JSON.stringify({ action, params }),
    })
  } catch {
    throw new ApiError(0, 'network', 'Could not reach the RADX Control Center server. Check your connection.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new ApiError(res.status, body.error ?? 'error', body.message ?? 'Request failed.')
    if (SESSION_ENDED.includes(err.code)) window.dispatchEvent(new CustomEvent('radx:session-ended', { detail: err }))
    throw err
  }
  return (body.data ?? body) as T
}

/** Records a client-side CSV export in the audit log before the file is created. */
export async function auditedDownload(name: string, rows: number, make: () => void) {
  await api('audit.export', { name, rows })
  make()
}
