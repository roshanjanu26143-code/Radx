// The live checks behind the Database, Storage and Hosting pages of a product.
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLinks, type Link } from '../../../supabase/functions/_shared/products/integrations.ts'

const OWN = 'a'.repeat(20), OTHER = 'b'.repeat(20)
const link = (id: string, kind: Link['kind'], ref: string, provider: Link['provider'] = 'supabase'): Link => ({ id, kind, provider, project_ref: ref, team: provider === 'vercel' ? 'team' : null })
function world(answers: Record<string, () => Response>, extra: object = {}) {
  const calls: [string, RequestInit | undefined][] = []
  const deps = { ownRef: OWN, ownUsage: async () => ({ tables: 7 }), ...extra, fetch: async (url: string, init?: RequestInit) => {
    calls.push([url, init]); const k = Object.keys(answers).find((x) => url.startsWith(x)); if (!k) throw new Error('no route'); return answers[k]()
  } }
  return { calls, deps }
}

test('the own project is counted in the database, and database and storage are asked once', async () => {
  const { calls, deps } = world({ [`https://${OWN}.supabase.co`]: () => new Response('', { status: 401 }) })
  const r = await checkLinks([link('1', 'database', OWN), link('2', 'storage', OWN)], null, deps)
  assert.deepEqual(r.map((x) => [x.id, x.status, x.usage]), [['1', 'ok', { tables: 7 }], ['2', 'ok', { tables: 7 }]])
  assert.equal(calls.length, 1)
})
test('another project without a token still shows its state and names the missing secret', async () => {
  const { calls, deps } = world({ [`https://${OTHER}.supabase.co`]: () => new Response('', { status: 401 }) })
  const [r] = await checkLinks([link('1', 'database', OTHER)], null, deps)
  assert.equal(r.status, 'ok'); assert.equal(r.usage, undefined); assert.equal(r.missing, 'SUPABASE_MANAGEMENT_TOKEN'); assert.equal(calls.length, 1)
})
test('with a token the totals are read through the read-only endpoint, and the token goes nowhere else', async () => {
  const { calls, deps } = world({ [`https://${OTHER}.supabase.co`]: () => new Response('', { status: 401 }), 'https://api.supabase.com/': () => Response.json([{ tables: 65 }], { status: 201 }) }, { supabaseToken: 'tok' })
  const [r] = await checkLinks([link('1', 'database', OTHER)], null, deps)
  assert.deepEqual(r.usage, { tables: 65 })
  assert.match(calls[1][0], /\/database\/query\/read-only$/); assert.equal(calls[0][1], undefined); assert.ok(!JSON.stringify(r).includes('tok'))
})
test('a refused token leaves the project working and says that sizes could not be read', async () => {
  const { deps } = world({ [`https://${OTHER}.supabase.co`]: () => new Response('', { status: 401 }), 'https://api.supabase.com/': () => new Response('', { status: 403 }) }, { supabaseToken: 'tok' })
  const [r] = await checkLinks([link('1', 'storage', OTHER)], null, deps)
  assert.equal(r.status, 'ok'); assert.match(r.error!, /HTTP 403/)
})
test('paused and unreachable projects are told apart', async () => {
  const { deps } = world({ [`https://${OTHER}.supabase.co`]: () => new Response('', { status: 540 }) })
  const r = await checkLinks([link('1', 'database', OTHER), link('2', 'database', 'c'.repeat(20))], null, deps)
  assert.deepEqual(r.map((x) => x.status), ['paused', 'down'])
})
test('hosting checks the live address and reads the last deployment', async () => {
  const { calls, deps } = world({ 'https://shop.example': () => new Response('ok'), 'https://api.vercel.com/': () => Response.json({ deployments: [{ state: 'READY', created: 5, meta: { githubCommitSha: '0123456789' } }] }) }, { vercelToken: 'v' })
  const [r] = await checkLinks([link('1', 'hosting', 'shop', 'vercel')], 'https://shop.example', deps)
  assert.equal(r.status, 'ok'); assert.deepEqual(r.deployment, { state: 'READY', created: 5, commit: '0123456' }); assert.match(calls[1][0], /app=shop&slug=team/)
})
test('hosting without a token or an address does not pretend to know', async () => {
  const { deps } = world({})
  const [r] = await checkLinks([link('1', 'hosting', 'shop', 'vercel')], null, deps)
  assert.equal(r.status, 'unknown'); assert.equal(r.missing, 'VERCEL_API_TOKEN')
})
