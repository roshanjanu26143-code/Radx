// Drives the two hostel pages of the real portal in Chrome on the local stack (up.sh). Three lanes of work run side by side.
//   APP=http://127.0.0.1:4180 OUT=/tmp/hostel-shots NODE_PATH=... node ui.mjs      Needs playwright-core and a build made for the local stack
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const { chromium } = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url)('playwright-core')
const APP = process.env.APP ?? 'http://127.0.0.1:4180', API = 'http://127.0.0.1:54321', OUT = process.env.OUT ?? '/tmp/hostel-shots', DB = 'hostel_e2e', only = process.env.ONLY?.split(',')
mkdirSync(OUT, { recursive: true })
let failed = 0; const problems = [], ok = (v, what) => { console.log(v ? 'ok  ' : 'FAIL', what); if (!v) failed++ }
const sql = q => execSync(`psql -d ${DB} -qAt`, { input: q }).toString().trim()
const schoolA = sql("select school_id from public.school_tenants where admin_email='admin@a.test'"), schoolB = sql("select school_id from public.school_tenants where admin_email='admin@b.test'"), today = sql("select (now() at time zone 'Asia/Kolkata')::date")
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' })
const login = async email => (await fetch(API + '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password: 'test-password' }) })).json()
async function portal(email, school = schoolA) {
  const s = await login(email), p = await (await b.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'Asia/Kolkata', acceptDownloads: true })).newPage(); p.setDefaultTimeout(9000)
  p.on('pageerror', e => problems.push(email + ': ' + e.message)); await p.addInitScript(([s, school]) => { localStorage.setItem('sb-127-auth-token', JSON.stringify(s)); localStorage.setItem('radx_active_school_id', school) }, [s, school]); p.token = s.access_token; return p
}
const rpc = async (token, fn, body) => { const r = await fetch(`${API}/rest/v1/rpc/hostel_${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, apikey: token }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) } }
const open = async (p, page) => { await p.goto(`${APP}/?tab=Hostel&page=${encodeURIComponent(page)}`); await p.locator('.workspace-panel h2').first().waitFor() }
const btn = (p, name, o) => p.getByRole('button', { name, ...o }), row = (p, name) => p.getByRole('row', { name }), dialog = p => p.locator('.hs-dialog'), shot = (p, n, o) => p.screenshot({ path: `${OUT}/${n}.png`, ...o })
const seen = async (l, what) => { try { await l.first().waitFor(); ok(true, what) } catch { ok(false, what) } }
const download = async (p, format) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.locator('.fp-formats').getByRole('button', { name: format }).click()]); const f = `${OUT}/${d.suggestedFilename()}`; await d.saveAs(f); return readFileSync(f) }

const lanes = {
  async students() {
    const p = await portal('admin@a.test'); await open(p, 'Hostel Students'); await seen(p.getByText(/16 present, 2 absent/), 'the list counts present and absent'); await seen(row(p, /2026-009/).getByText('(late)'), 'a student who is late is pointed out'); await shot(p, 'students')
    await btn(p, 'Add students').click(); await dialog(p).getByLabel('Find in student records').fill('2026-03'); await dialog(p).getByRole('checkbox').nth(0).check(); await dialog(p).getByRole('checkbox').nth(1).check(); await dialog(p).getByLabel('Room').fill('201'); await shot(p, 'add'); await btn(p, 'Add 2').click()
    await seen(p.getByText(/18 present, 2 absent/), 'two students are added from the student records'); ok(sql("select count(*) from hostel_students where room='201'") === '2', 'with their room')
    const r = row(p, /2026-001/); await btn(r, 'Mark leave').click(); await dialog(p).getByLabel('Reason').fill('Going home'); await shot(p, 'leave'); await btn(dialog(p), 'Mark leave').click(); await seen(r.getByText('Absent', { exact: true }), 'leave marks the student absent')
    await btn(r, 'Mark back').click(); await seen(r.getByText('Present', { exact: true }), 'and Mark back marks them present')
    await btn(r, 'Mark leave').click(); await dialog(p).getByLabel('First day').fill('2020-01-01'); await dialog(p).getByLabel('Last day').fill('2020-01-02'); await btn(dialog(p), 'Mark leave').click(); await seen(dialog(p).getByRole('alert'), 'wrong dates are explained in the window'); await p.keyboard.press('Escape'); await dialog(p).waitFor({ state: 'detached' })
    await btn(r, /^Room of/).click(); await dialog(p).getByLabel('Room').fill('305'); await btn(dialog(p), 'Save').click(); await seen(r.getByText('305'), 'the room is changed')
    sql("update school_people set full_name='Zoya Renamed', details=details||'{\"section\":\"D\"}' where person_id='ST002'"); await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await seen(row(p, /Zoya Renamed/), 'a new name in the student record shows by itself')
    await btn(row(p, /2026-008/), 'Remove').click(); await btn(dialog(p), 'Remove').click(); await seen(p.getByText(/17 present, 2 absent/), 'a student is removed')
    await btn(p, /Filter, print/).click(); await p.getByLabel('Status').selectOption('absent'); await p.waitForTimeout(300); ok(await p.locator('tbody tr').count() === 2, 'the filter shows only absent students'); ok((await download(p, 'PDF')).subarray(0, 4).toString() === '%PDF', 'PDF download'); ok((await download(p, 'Excel')).subarray(0, 2).toString() === 'PK', 'Excel download')
    await p.getByLabel('Day', { exact: true }).fill(sql("select (now() at time zone 'Asia/Kolkata')::date - 3")); await p.keyboard.press('Escape'); await seen(p.getByText('This is the list of a past day.'), 'a past day opens'); ok(await p.locator('tbody tr').count() === 1, 'and shows who was absent then')
  },
  async visitors() {
    const p = await portal('warden@a.test'); await open(p, 'Hostel Visitors'); await seen(p.getByText(/1 inside now/), 'a warden login opens the visitors'); await btn(p, 'New entry').click(); ok(await btn(dialog(p), 'Save entry').isDisabled(), 'an entry needs a student'); await dialog(p).getByLabel('Student to visit').fill('2026-005'); await dialog(p).locator('.hs-found button').first().click()
    await dialog(p).getByLabel('Visitor name').fill('Ravi Kumar'); await dialog(p).getByLabel('Mobile number').fill('12'); await dialog(p).getByLabel('Relation').fill('Father'); await btn(dialog(p), 'Save entry').click(); await seen(dialog(p).getByText(/valid 10-digit/), 'a wrong number is refused'); await dialog(p).getByLabel('Mobile number').fill('98765 12345'); await shot(p, 'entry'); await btn(dialog(p), 'Save entry').click()
    await seen(p.getByText(/2 inside now/), 'the entry is saved with its time'); await shot(p, 'visitors'); await btn(row(p, /Ravi Kumar/), 'Mark exit').click(); await seen(p.getByText(/1 inside now/), 'Mark exit saves the exit time')
    ok(!await p.getByText('Hostel students').count() && (await rpc(p.token, 'mark_leave', { p_school_id: schoolA, p_student: 'ST005', p_from: today, p_to: today })).status >= 400, 'without the Students page this login cannot mark leave')
  },
  async others() {
    const p = await portal('admin@b.test', schoolB); await open(p, 'Hostel Students'); await seen(p.getByText('No hostel students yet'), 'another school starts empty'); for (const [fn, body] of [['students_list', {}], ['candidates', {}], ['visitors_list', { p_from: today, p_to: today }], ['mark_back', { p_student: 'ST004' }]]) ok((await rpc(p.token, fn, { p_school_id: schoolA, ...body })).status >= 400, 'the admin of another school cannot call ' + fn)
    ok((await fetch(API + '/rest/v1/hostel_visitors?select=*', { headers: { authorization: 'Bearer ' + p.token, apikey: p.token } })).status >= 400, 'tables cannot be read directly')
  },
}
await Promise.all(Object.entries(lanes).filter(([k]) => !only || only.includes(k)).map(([k, go]) => go().catch(async e => { ok(false, k + ' stopped: ' + e.message.split('\n').slice(0, 4).join(' ')); for (const c of b.contexts()) for (const p of c.pages()) await shot(p, 'stopped-' + k).catch(() => {}) })))
ok(!problems.length, 'no page errors ' + problems.join(' | ')); await b.close(); console.log(failed ? failed + ' failed' : 'All browser checks passed'); process.exit(failed ? 1 : 0)
