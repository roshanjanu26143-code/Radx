// Development only: runs the Control Center and Acadamix screens against the LOCAL dummy database (radx_demo), never the live project.
// It answers the two addresses the apps call (/api/rpc and /rest/v1) by running the real database functions through psql.
// See docs/storage-billing.md for how to start it.
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'

const DB = 'radx_demo', host = process.env.PGHOST ?? 'localhost'
if (!['localhost', '127.0.0.1'].includes(host) && !host.startsWith('/')) throw new Error('The demo server only talks to a local database')
const OWNER = '00000000-0000-0000-0000-0000000000f1'
const source = readFileSync(new URL('../../functions/platform-admin/index.ts', import.meta.url), 'utf8')
const RPC = Object.fromEntries([...source.matchAll(/^\s+"?([\w.]+)"?: \{ fn: "(cc_\w+)", params: \[([^\]]*)\]/gm)].map((m) => [m[1], { fn: m[2], params: [...m[3].matchAll(/"(\w+)"/g)].map((x) => x[1]) }]))
const lit = (v) => (v === null || v === undefined ? 'null' : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`)
const sql = (text) => new Promise((ok, fail) => { const p = execFile('psql', ['-d', DB, '-Atq', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { maxBuffer: 5e7, env: { ...process.env, PGHOST: host, PGUSER: process.env.PGUSER ?? 'postgres' } }, (e, out, err) => (e ? fail(new Error(/ERROR:\s+(.*)/.exec(err)?.[1] ?? 'failed')) : ok(out.trim()))); p.stdin.end(text) })
const call = (user, admin, fn, args) => sql(`create temp table o(v text); grant all on o to authenticated;
 select set_config('request.jwt.claims', ${lit({ sub: user, aal: 'aal2', role: 'authenticated' })}, false) \\g /dev/null
 select set_config('request.headers', ${admin ? "json_build_object('x-radx-gateway', (select secret from vault.secrets where name = 'radx_platform_gateway_secret'))::text" : "'{}'"}, false) \\g /dev/null
 set role authenticated; insert into o select to_json(${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})); select v from o;`)
const body = async (req) => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {} }

// a demo RADX owner, so the guarded functions accept the calls
await sql(`insert into auth.users(id, email) values ('${OWNER}', 'owner@radx.example') on conflict do nothing;
 insert into auth.mfa_factors(user_id, status) select '${OWNER}', 'verified' where not exists (select 1 from auth.mfa_factors where user_id = '${OWNER}');
 insert into platform_admins(user_id, email, full_name, role_code, must_change_password) values ('${OWNER}', 'owner@radx.example', 'Demo Owner', 'super_owner', false) on conflict do nothing;
 select private.stg_tick(); select private.platform_collect();`)
createServer(async (req, res) => {
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); res.end(typeof value === 'string' ? value : JSON.stringify(value)) }
  if (req.method === 'OPTIONS') return send(200, {})
  const url = new URL(req.url, 'http://x')
  try {
    if (url.pathname === '/api/rpc') {
      const { action, params = {} } = await body(req)
      if (action === 'session.info') return send(200, { data: { ok: true, role: 'super_owner', mfa_enrolled: true, aal: 'aal2', must_change_password: false, session_idle_minutes: 60, permissions: [] } })
      if (action === 'me') return send(200, { data: { user_id: OWNER, email: 'owner@radx.example', full_name: 'Demo Owner', role: 'super_owner', role_name: 'Super Owner', unread_notifications: 0, permissions: (await sql('select code from platform_permissions')).split('\n'), settings: { platform_name: 'RADX Control Center', organisation_name: 'RADX', brand_color: '#2563eb', logo_url: null, maintenance_mode: false, session_idle_minutes: 60 } } })
      if (action === 'products.list') return send(200, { data: { can_manage: true, products: [{ id: '1', slug: 'acadamix', name: 'Acadamix', tagline: '', status: 'live', customer_label: 'Schools', accent_color: null, is_public: true, sort_order: 1, customers: null, latest_release: null, releases_published: 0, downloads_30d: 0 }] } })
      const f = RPC[action]; if (!f || Object.keys(params).some((k) => !f.params.includes(k))) return send(400, { error: 'unknown', message: `Not in the demo: ${action}` })
      const out = await call(OWNER, true, f.fn, Object.fromEntries(f.params.map((k) => [k, params[k] ?? null])))
      if (/^(usage|requests|storage|transport)\.action$/.test(action)) await sql('select private.stg_scan(); select private.platform_collect();')
      return send(200, `{"data":${out || 'null'}}`)
    }
    const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname)
    if (rpc) {
      const args = await body(req), user = await sql(`select admin_user_id from school_tenants where school_id = ${lit(args.p_school_id ?? process.env.DEMO_SCHOOL ?? '2026RADX001')}`)
      const out = await call(user, false, rpc[1], args); if (rpc[1] === 'request_additional_storage') await sql('select private.platform_collect()')
      return send(200, out || 'null')
    }
    if (url.pathname === '/rest/v1/school_tenants') { const row = await sql(`select to_json(t) from school_tenants t where school_id = ${lit((url.searchParams.get('school_id') ?? 'eq.2026RADX001').slice(3))}`); return send(200, (req.headers.accept ?? '').includes('object') ? row : `[${row}]`) }
    return send(200, (req.headers.accept ?? '').includes('object') ? 'null' : [])
  } catch (e) { return send(400, { error: 'failed', message: e.message, code: 'P0001' }) }
}).listen(4100, '127.0.0.1', () => console.log('Dummy data on http://127.0.0.1:4100'))
