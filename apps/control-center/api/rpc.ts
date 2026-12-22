// RADX Control Center - server-side session proxy ("backend for frontend") on Vercel.
//
// The browser talks ONLY to this same-origin endpoint (POST /api/rpc). It never sees a Supabase token:
//   * access token (15 min) and refresh token live in __Host- cookies: HttpOnly, Secure, SameSite=Strict, Path=/;
//   * the access token is refreshed here (Supabase rotates the refresh token on every use and detects reuse);
//   * CSRF: SameSite=Strict + same-origin Origin / Sec-Fetch-Site checks + a required custom header + JSON only;
//   * the request is forwarded to the platform-admin Edge Function together with a Vercel OIDC token that proves it
//     came from this project's production deployment, plus the real client IP and user agent.
// All authorisation (admin status, MFA, role permissions, lockouts) happens in the Edge Function and the database.
declare const process: { env: Record<string, string | undefined> }

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'https://rofbsjdsxqwbccnoyvyp.supabase.co'
// Publishable (browser-safe) key: only used for the Auth refresh endpoint.
const PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_KgShQ5e1PN7kV6XeftBVCg_RI8zTV3c'
const EDGE = `${SUPABASE_URL}/functions/v1/platform-admin`

export const AT = '__Host-radx_at'
export const RT = '__Host-radx_rt'
const ACCESS_MAX_AGE = 15 * 60
const REFRESH_MAX_AGE = 12 * 60 * 60 // the database gate enforces the configured maximum session age
const REFRESH_AFTER_S = 13 * 60 // refresh before the Edge Function's 15-minute limit
const ANONYMOUS = new Set(['auth.login', 'auth.bootstrap', 'auth.reset_request', 'auth.recovery_session'])
const SESSION_ENDED = new Set(['invalid_session', 'session_expired', 'session_revoked', 'admin_suspended', 'not_platform_admin', 'ip_not_allowed', 'not_signed_in'])

type Env = { oidcToken?: string; bffSecret?: string }
type Session = { access_token: string; refresh_token: string }

const json = (body: unknown, status: number, cookies: string[] = []) => {
  const h = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  for (const c of cookies) h.append('Set-Cookie', c)
  return new Response(JSON.stringify(body), { status, headers: h })
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}
const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`
export const sessionCookies = (s: Session) => [cookie(AT, s.access_token, ACCESS_MAX_AGE), cookie(RT, s.refresh_token, REFRESH_MAX_AGE)]
export const clearCookies = () => [cookie(AT, '', 0), cookie(RT, '', 0)]

function tokenAge(token: string): number {
  try {
    const p = token.split('.')[1]
    const claims = JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(p.length / 4) * 4, '=')))
    return typeof claims.iat === 'number' ? Date.now() / 1000 - claims.iat : Infinity
  } catch { return Infinity }
}

async function refresh(refreshToken: string, fetchImpl: typeof fetch): Promise<Session | null> {
  const res = await fetchImpl(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST', headers: { apikey: PUBLISHABLE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refreshToken }),
  }).catch(() => null)
  if (!res?.ok) return null
  const j = await res.json().catch(() => null)
  return j?.access_token && j?.refresh_token ? { access_token: j.access_token, refresh_token: j.refresh_token } : null
}

export async function handle(request: Request, env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  // ---- CSRF / cross-site protection
  const self = new URL(request.url).origin
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  if (!origin || origin !== self || (site && site !== 'same-origin') || request.headers.get('x-radx-request') !== '1'
    || !(request.headers.get('content-type') ?? '').startsWith('application/json')) {
    return json({ error: 'forbidden_origin', message: 'Request refused.' }, 403)
  }
  if (!env.oidcToken && !env.bffSecret) return json({ error: 'proxy_not_configured', message: 'The Control Center server is not configured.' }, 503)

  const raw = await request.text()
  if (raw.length > 200_000) return json({ error: 'payload_too_large' }, 413)
  let action = ''
  try { action = String(JSON.parse(raw)?.action ?? '') } catch { return json({ error: 'invalid_json' }, 400) }

  const cookies = parseCookies(request.headers.get('cookie'))
  let at = cookies[AT] ?? ''
  const rt = cookies[RT] ?? ''
  const setCookies: string[] = []
  let refreshed = false
  const doRefresh = async () => {
    refreshed = true
    const s = rt ? await refresh(rt, fetchImpl) : null
    if (!s) return false
    at = s.access_token
    setCookies.push(...sessionCookies(s))
    return true
  }

  if (!ANONYMOUS.has(action)) {
    if (!at && !rt) return json({ error: 'not_signed_in', message: 'Sign in to continue.' }, 401, clearCookies())
    if ((!at || tokenAge(at) > REFRESH_AFTER_S) && !(await doRefresh())) {
      return json({ error: 'session_expired', message: 'Your session has ended. Sign in again.' }, 401, clearCookies())
    }
  }

  const ip = (request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64)
  const forward = () => {
    const h: Record<string, string> = { 'Content-Type': 'application/json', Origin: self, 'x-radx-client-ip': ip, 'x-radx-client-ua': (request.headers.get('user-agent') ?? '').slice(0, 300) }
    if (env.oidcToken) h['x-vercel-oidc-token'] = env.oidcToken
    else if (env.bffSecret) h['x-radx-bff-secret'] = env.bffSecret
    if (at && !ANONYMOUS.has(action)) h.Authorization = `Bearer ${at}`
    return fetchImpl(EDGE, { method: 'POST', headers: h, body: raw })
  }

  let res: Response
  try { res = await forward() } catch { return json({ error: 'upstream_unavailable', message: 'Could not reach the RADX platform API.' }, 502, setCookies) }
  let body = await res.json().catch(() => ({})) as Record<string, any>
  if (res.status === 401 && body.error === 'token_refresh_required' && !refreshed && await doRefresh()) {
    try { res = await forward() } catch { return json({ error: 'upstream_unavailable', message: 'Could not reach the RADX platform API.' }, 502, setCookies) }
    body = await res.json().catch(() => ({}))
  }

  // Tokens issued by sign-in, MFA verification or a recovery link go into cookies and are removed from the response.
  if (body.session?.access_token && body.session?.refresh_token) {
    setCookies.push(...sessionCookies(body.session))
    delete body.session
  }
  if (body.signed_out || (res.status === 401 || res.status === 403) && SESSION_ENDED.has(body.error)) setCookies.push(...clearCookies())
  return json(body, res.status, setCookies)
}

const envFrom = (request: Request): Env => ({
  oidcToken: request.headers.get('x-vercel-oidc-token') ?? process.env.VERCEL_OIDC_TOKEN,
  bffSecret: process.env.RADX_BFF_SECRET,
})

export async function POST(request: Request) { return handle(request, envFrom(request)) }
export async function GET() { return json({ error: 'method_not_allowed' }, 405) }
