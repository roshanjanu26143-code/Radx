// Unit tests for the session proxy (api/rpc.ts). Run: node --experimental-strip-types --test tests/bff.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handle, AT, RT } from '../api/rpc.ts'

const ORIGIN = 'https://radx-control.vercel.app'
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (ageS: number) => `h.${b64({ iat: Math.floor(Date.now() / 1000) - ageS, aal: 'aal2' })}.s`
const env = { oidcToken: 'oidc-token' }

function req(action: string, opts: { cookie?: string; origin?: string | null; header?: boolean; method?: string; params?: object } = {}) {
  const h: Record<string, string> = { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7', 'user-agent': 'TestUA', 'sec-fetch-site': 'same-origin' }
  if (opts.origin !== null) h.origin = opts.origin ?? ORIGIN
  if (opts.header !== false) h['x-radx-request'] = '1'
  if (opts.cookie) h.cookie = opts.cookie
  return new Request(`${ORIGIN}/api/rpc`, { method: opts.method ?? 'POST', headers: h, body: opts.method === 'GET' ? undefined : JSON.stringify({ action, params: opts.params ?? {} }) })
}
type Call = { url: string; headers: Record<string, string>; body: string }
function upstream(responses: Array<{ status: number; body: unknown }>, refreshOk = true) {
  const calls: Call[] = []; const refreshes: string[] = []
  const f = (async (url: string, init: RequestInit) => {
    if (url.includes('/auth/v1/token')) {
      refreshes.push(JSON.parse(String(init.body)).refresh_token)
      return refreshOk ? new Response(JSON.stringify({ access_token: jwt(0), refresh_token: 'rt-2' }), { status: 200 }) : new Response('{}', { status: 400 })
    }
    calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) })
    const r = responses.shift() ?? { status: 200, body: { data: {} } }
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as typeof fetch
  return { f, calls, refreshes }
}
const cookies = (r: Response) => r.headers.getSetCookie()

test('rejects cross-site, missing header, wrong method and unconfigured proxy', async () => {
  const u = upstream([])
  assert.equal((await handle(req('me', { origin: 'https://evil.example' }), env, u.f)).status, 403)
  assert.equal((await handle(req('me', { origin: null }), env, u.f)).status, 403)
  assert.equal((await handle(req('me', { header: false }), env, u.f)).status, 403)
  assert.equal((await handle(req('me', { method: 'GET' }), env, u.f)).status, 405)
  assert.equal((await handle(req('auth.login'), {}, u.f)).status, 503)
  assert.equal(u.calls.length, 0)
})

test('login: tokens go into HttpOnly cookies and never into the response body', async () => {
  const u = upstream([{ status: 200, body: { session: { access_token: jwt(0), refresh_token: 'rt-1' }, mfa_enrolled: true } }])
  const r = await handle(req('auth.login', { params: { email: 'a@b.c', password: 'x' } }), env, u.f)
  const body = await r.json()
  assert.equal(r.status, 200)
  assert.equal(body.session, undefined)
  assert.ok(!JSON.stringify(body).includes('rt-1'))
  const c = cookies(r)
  assert.ok(c.some((x) => x.startsWith(`${AT}=`) && /HttpOnly/.test(x) && /Secure/.test(x) && /SameSite=Strict/.test(x) && /Max-Age=900/.test(x)))
  assert.ok(c.some((x) => x.startsWith(`${RT}=rt-1`) && /HttpOnly/.test(x)))
  assert.equal(u.calls[0].headers.Authorization, undefined)
  assert.equal(u.calls[0].headers['x-vercel-oidc-token'], 'oidc-token')
  assert.equal(u.calls[0].headers['x-radx-client-ip'], '203.0.113.7')
  assert.equal(u.calls[0].headers['x-radx-client-ua'], 'TestUA')
})

test('authenticated call without a session is refused locally', async () => {
  const u = upstream([])
  const r = await handle(req('me'), env, u.f)
  assert.equal(r.status, 401)
  assert.equal(u.calls.length, 0)
})

test('fresh access token is forwarded as a bearer token', async () => {
  const at = jwt(60)
  const u = upstream([{ status: 200, body: { data: { ok: 1 } } }])
  const r = await handle(req('me', { cookie: `${AT}=${at}; ${RT}=rt-1` }), env, u.f)
  assert.equal(r.status, 200)
  assert.equal(u.calls[0].headers.Authorization, `Bearer ${at}`)
  assert.equal(u.refreshes.length, 0)
})

test('access token older than 13 minutes is refreshed (rotation) before forwarding', async () => {
  const u = upstream([{ status: 200, body: { data: {} } }])
  const r = await handle(req('me', { cookie: `${AT}=${jwt(14 * 60)}; ${RT}=rt-1` }), env, u.f)
  assert.equal(r.status, 200)
  assert.deepEqual(u.refreshes, ['rt-1'])
  assert.ok(cookies(r).some((x) => x.startsWith(`${RT}=rt-2`)))
  assert.notEqual(u.calls[0].headers.Authorization, `Bearer ${jwt(14 * 60)}`)
})

test('token_refresh_required from the API triggers one refresh and one retry', async () => {
  const u = upstream([{ status: 401, body: { error: 'token_refresh_required' } }, { status: 200, body: { data: { ok: 1 } } }])
  const r = await handle(req('me', { cookie: `${AT}=${jwt(60)}; ${RT}=rt-1` }), env, u.f)
  assert.equal(r.status, 200)
  assert.equal(u.calls.length, 2)
  assert.equal(u.refreshes.length, 1)
})

test('failed refresh ends the session and clears both cookies', async () => {
  const u = upstream([], false)
  const r = await handle(req('me', { cookie: `${RT}=stolen-or-reused` }), env, u.f)
  assert.equal(r.status, 401)
  assert.equal(u.calls.length, 0)
  assert.ok(cookies(r).every((x) => /Max-Age=0/.test(x)) && cookies(r).length === 2)
})

test('session-ending API errors and logout clear the cookies', async () => {
  const u = upstream([{ status: 401, body: { error: 'session_revoked' } }, { status: 200, body: { ok: true, signed_out: true } }])
  const r1 = await handle(req('me', { cookie: `${AT}=${jwt(10)}; ${RT}=rt-1` }), env, u.f)
  assert.ok(cookies(r1).some((x) => x.startsWith(`${AT}=;`) && /Max-Age=0/.test(x)))
  const r2 = await handle(req('auth.logout', { cookie: `${AT}=${jwt(10)}; ${RT}=rt-1` }), env, u.f)
  assert.ok(cookies(r2).some((x) => x.startsWith(`${RT}=;`) && /Max-Age=0/.test(x)))
})

test('a 403 permission error keeps the session', async () => {
  const u = upstream([{ status: 403, body: { error: 'forbidden:billing.manage' } }])
  const r = await handle(req('billing.action', { cookie: `${AT}=${jwt(10)}; ${RT}=rt-1` }), env, u.f)
  assert.equal(r.status, 403)
  assert.equal(cookies(r).length, 0)
})
