// Hands one finished build to RADX (edge function software-updates). Runs only in .github/workflows/portal-builds.yml, which proves
// itself with GitHub's own signed identity, so there is no key to store or to leak.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const { PRODUCT, RADX_BUILDS_URL, ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN } = process.env
const dir = `dist-portals/${PRODUCT}`, page = PRODUCT === 'parent_portal' ? 'parent.html' : 'bus-device.html'

// the identity is short-lived, so each request asks for a fresh one only when the last is older than two minutes
let token = '', at = 0
async function identity() {
  if (Date.now() - at < 120_000) return token
  const r = await fetch(`${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=radx-software-updates`, { headers: { authorization: `bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } })
  if (!r.ok) throw new Error(`GitHub gave no identity (${r.status})`)
  token = (await r.json()).value; at = Date.now(); return token
}
async function call(method, path, body) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${RADX_BUILDS_URL}/${PRODUCT}${path}`, { method, body, headers: { authorization: `Bearer ${await identity()}` } }).catch(e => ({ ok: false, status: 0, text: async () => e.message }))
    if (r.ok) return await r.json()
    const why = await r.text()
    if (attempt === 4 || (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 422)) throw new Error(`${method} ${path || '/'}: ${r.status} ${why}`)
    await new Promise(done => setTimeout(done, attempt * 2000))
  }
}

const names = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(f => f.isFile()).map(f => `${f.parentPath}/${f.name}`.slice(dir.length + 1)).filter(f => f !== page)
const files = await Promise.all(names.map(async path => { const b = await readFile(`${dir}/${path}`); return { path, size: b.length, sha256: createHash('sha256').update(b).digest('hex') } }))
const started = await call('POST', '', JSON.stringify({ html: await readFile(`${dir}/${page}`, 'utf8'), files, message: execFileSync('git', ['log', '-1', '--format=%s'], { encoding: 'utf8' }).trim() }))
if (!started.ready) {
  for (const f of files) await call('PUT', `/files/${f.path}`, await readFile(`${dir}/${f.path}`))
  await call('POST', '/finish')
}
console.log(`Build ${started.build} of ${PRODUCT} is ready in the RADX Control Center: ${files.length} files, ${Math.round(files.reduce((n, f) => n + f.size, 0) / 1024)} KB.`)
