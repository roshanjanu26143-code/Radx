import { liveVersion, VERSION } from './version'

/** Calls to the transport service. Neither app holds a database key that could read anything: every answer depends on the token. */
const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/transport-api`

export class ApiError extends Error { constructor(public status: number, message: string) { super(message) } }
/** No answer at all: the phone is offline or the service cannot be reached. */
export const isOffline = (e: unknown) => e instanceof ApiError && e.status === 0

export async function api<T>(action: string, body: object = {}, token?: string | null): Promise<T> {
  let r: Response
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 25_000)
  try { r = await fetch(url, { method: 'POST', signal: stop.signal, headers: { 'Content-Type': 'application/json', ...(token ? { 'x-transport-token': token } : {}) }, body: JSON.stringify({ action, app_version: VERSION, ...body }) }) }
  catch { throw new ApiError(0, 'No internet connection. Check it and try again.') }
  finally { clearTimeout(timer) }
  const data = await r.json().catch(() => null)
  if (!r.ok || !data) throw new ApiError(r.ok ? 502 : r.status, data?.error || 'The service did not answer properly. Please try again.')
  if (typeof data.live_version === 'string') liveVersion(data.live_version)
  return data as T
}
export const messageOf = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Please try again.'

export const store = {
  get<T>(key: string): T | null { try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null } },
  set(key: string, value: unknown) { try { if (value === null || value === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)) } catch { /* private window */ } },
}
