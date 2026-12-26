// Shared by updates.mjs and phones.mjs: a browser, the Control Center in it, and small helpers.
// The page function keeps an answer for 10 seconds, so a switch that is taken back can need twice that time here.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
export const CC = 'http://127.0.0.1:4900/software-updates', SITE = 'http://127.0.0.1:4800', API = 'http://127.0.0.1:54400', S = process.env.SHOTS
export const ok = (c, t) => { if (!c) throw new Error(`FAIL ${t}`); console.log('ok', t) }
export const live = async path => (await fetch(SITE + path)).headers.get('x-radx-version')
export const both = async (parent, bus, t) => { const a = await live('/parent/'), b = await live('/bus-device'); ok(a === parent && b === bus, `${t} (parent ${a}, bus ${b})`) }
export const send = async (n, product, message, change = (path, b) => b) => {
  const dir = `dist-portals/${n}/${product}`, page = product === 'parent_portal' ? 'parent.html' : 'bus-device.html', token = btoa(JSON.stringify({ sha: n + 'a'.repeat(39), run_number: String(n), run_id: String(n) }))
  const call = async (method, path, body) => { const r = await fetch(`${API}/functions/v1/software-updates/builds/${product}${path}`, { method, body, headers: { authorization: `Bearer ${token}` } }); if (!r.ok) throw new Error(`${path} ${await r.text()}`) }
  const files = readdirSync(dir).filter(f => f !== page).map(path => { const b = change(path, readFileSync(`${dir}/${path}`)); return { path, size: b.length, sha256: createHash('sha256').update(b).digest('hex') } })
  await call('POST', '', JSON.stringify({ html: readFileSync(`${dir}/${page}`, 'utf8'), files, message })); for (const f of files) await call('PUT', `/files/${f.path}`, change(f.path, readFileSync(`${dir}/${f.path}`))); await call('POST', '/finish')
  return files
}

export const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--no-sandbox'] })
export const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' }), p = await ctx.newPage(), problems = []
p.setDefaultTimeout(45_000); p.on('pageerror', e => problems.push(e.message))
export const shot = (n, page = p) => S && page.screenshot({ path: `${S}/${n}.png`, fullPage: true })
export const card = name => p.getByRole('region', { name, exact: true }), parent = card('RADX Parent Portal'), bus = card('RADX Bus Portal'), desk = card('RADX Acadamix Desktop App'), dialog = () => p.getByRole('dialog').last()
export const confirm = async (label, typed) => { await dialog().getByLabel(/^Reason/).fill('Click-through test'); if (typed) await dialog().getByLabel(/to confirm/).fill(typed); await dialog().getByRole('button', { name: label, exact: true }).click() }
export const closed = () => p.getByRole('dialog').waitFor({ state: 'detached' })
export const go = () => p.goto(CC, { waitUntil: 'networkidle' })
export const publish = async (product, version, text, how = async () => {}) => {
  await p.getByRole('button', { name: 'Publish new version' }).click(); await dialog().getByLabel(/^App/).selectOption(product); await dialog().getByLabel(/^Version number/).fill(version)
  await dialog().getByLabel(/^Release title/).fill(`Release ${version}`); await how(); await dialog().getByLabel('Update description').fill(text); await dialog().getByLabel('Release note', { exact: true }).fill('Announcements open faster on slow phones')
  await dialog().getByRole('button', { name: 'Add a note' }).click(); await dialog().getByLabel('Category').nth(1).selectOption('fixes'); await dialog().getByLabel('Release note', { exact: true }).nth(1).fill('The bus stays in the middle of the map'); await dialog().getByRole('button', { name: 'Review' }).click(); await dialog().getByText('What users see').waitFor(); if (how.shot) await shot(how.shot); await confirm('Publish version', version); await closed()
}
