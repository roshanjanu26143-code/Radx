// Started by run.sh. The Super Admin clicks; the test looks at what the live website and a parent's phone really get.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
const CC = 'http://127.0.0.1:4900/software-updates', SITE = 'http://127.0.0.1:4800', API = 'http://127.0.0.1:54400', S = process.env.SHOTS
const ok = (c, t) => { if (!c) throw new Error(`FAIL ${t}`); console.log('ok', t) }
const live = async path => (await fetch(SITE + path)).headers.get('x-radx-version')
const both = async (parent, bus, t) => { const a = await live('/parent/'), b = await live('/bus-device'); ok(a === parent && b === bus, `${t} (parent ${a}, bus ${b})`) }
const send = async (n, product, message) => {
  const dir = `dist-portals/${n}/${product}`, page = product === 'parent_portal' ? 'parent.html' : 'bus-device.html', token = btoa(JSON.stringify({ sha: n + 'a'.repeat(39), run_number: String(n), run_id: String(n) }))
  const call = async (method, path, body) => { const r = await fetch(`${API}/functions/v1/software-updates/builds/${product}${path}`, { method, body, headers: { authorization: `Bearer ${token}` } }); if (!r.ok) throw new Error(`${path} ${await r.text()}`) }
  const files = readdirSync(dir).filter(f => f !== page).map(path => { const b = readFileSync(`${dir}/${path}`); return { path, size: b.length, sha256: createHash('sha256').update(b).digest('hex') } })
  await call('POST', '', JSON.stringify({ html: readFileSync(`${dir}/${page}`, 'utf8'), files, message })); for (const f of files) await call('PUT', `/files/${f.path}`, readFileSync(`${dir}/${f.path}`)); await call('POST', '/finish')
  return files
}

const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--no-sandbox'] })
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' }), p = await ctx.newPage(), problems = []
p.setDefaultTimeout(20_000); p.on('pageerror', e => problems.push(e.message))
const shot = (n, page = p) => S && page.screenshot({ path: `${S}/${n}.png`, fullPage: true })
const card = name => p.getByRole('region', { name, exact: true }), parent = card('RADX Parent Portal'), bus = card('RADX Bus Portal'), desk = card('RADX Acadamix Desktop App'), dialog = () => p.getByRole('dialog').last()
const confirm = async (label, typed) => { await dialog().getByLabel(/^Reason/).fill('Click-through test'); if (typed) await dialog().getByLabel(/to confirm/).fill(typed); await dialog().getByRole('button', { name: label, exact: true }).click() }
const closed = () => p.getByRole('dialog').waitFor({ state: 'detached' })
const go = () => p.goto(CC, { waitUntil: 'networkidle' })
const publish = async (product, version, text) => {
  await p.getByRole('button', { name: 'Publish new version' }).click(); await dialog().getByLabel(/^App/).selectOption(product); await dialog().getByLabel(/^Version number/).fill(version)
  await dialog().getByLabel('Update description').fill(text); await dialog().getByLabel('Release note', { exact: true }).fill('Announcements open faster on slow phones')
  await dialog().getByRole('button', { name: 'Add a note' }).click(); await dialog().getByLabel('Category').nth(1).selectOption('fixes'); await dialog().getByLabel('Release note', { exact: true }).nth(1).fill('The bus stays in the middle of the map'); await confirm('Publish version'); await closed()
}

await both('original', 'original', 'before anything is published both apps show the page that comes with the website')
await go(); await parent.getByText('Up to date').waitFor(); ok(await parent.getByRole('button', { name: 'UPDATE NOW' }).isDisabled(), 'UPDATE NOW is off without a new version')
await send(1, 'parent_portal', 'Parent Portal: faster announcements'); await send(1, 'bus_portal', 'Bus Portal: larger buttons'); await go()
await publish('parent_portal', '2.0.0', 'Faster announcements and a calmer bus map.'); await parent.getByText('Update available').waitFor(); await publish('bus_portal', '2.0.0', 'Larger buttons for drivers.'); await bus.getByText('Update available').waitFor()
await both('original', 'original', 'publishing a version changes nothing for schools'); await shot('1-updates-available')

// a parent's phone that is open during all of this
const phone = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await phone.goto(`${SITE}/parent/`); await phone.evaluate(() => { localStorage.setItem('transport-parent-token', JSON.stringify('1'.repeat(64))) }); await phone.reload(); await phone.getByRole('navigation').waitFor()
const phoneVersion = () => phone.locator('meta[name=radx-version]').getAttribute('content'); ok(await phoneVersion() === 'original', 'the phone runs the original version')

await parent.getByRole('button', { name: 'UPDATE NOW' }).click(); await dialog().getByText('Live now').waitFor(); await shot('2-confirm')
await confirm('Update now', '1.0.0'); await dialog().locator('.alert-error').waitFor(); ok(await live('/parent/') === 'original', 'a wrong confirmation starts nothing')
await confirm('Update now', '2.0.0'); await parent.getByRole('progressbar').waitFor(); ok(await parent.getByText(/was successful/).count() === 0, 'no success is shown while it runs'); await shot('3-running')
await parent.getByText('Update to 2.0.0 was successful').waitFor(); await p.getByText('RADX Parent Portal: 2.0.0 is live and was checked').waitFor(); await both('2.0.0', 'original', 'only the Parent Portal was updated')
await phone.waitForTimeout(500); await phone.evaluate(() => { dispatchEvent(new Event('online')) }); await phone.waitForTimeout(1000); ok(await phoneVersion() === 'original', 'the phone does not reload while it is being read')
await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await phone.waitForFunction(() => document.querySelector('meta[name=radx-version]')?.content === '2.0.0'); await phone.getByRole('navigation').waitFor(); ok(true, 'the phone loads the new version when the parent comes back to it, and stays signed in')
ok((await phone.evaluate(() => performance.getEntriesByType('resource').map(r => r.name))).some(u => u.includes('/assets/apps/parent_portal/1aaaaaa-1/')), 'its program comes from the published build')

// a check that fails
const files = await send(2, 'parent_portal', 'Parent Portal: results by subject'); await go(); await publish('parent_portal', '2.1.0', 'Results are grouped by subject.')
await fetch(`${API}/test/break?file=${files.find(f => f.path.startsWith('App-')).path}`); await parent.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '2.1.0')
await parent.getByText('Update to 2.1.0 failed, 2.0.0 is still live').waitFor(); await both('2.0.0', 'original', 'a failed check puts the earlier version back'); await shot('4-failed')
await parent.getByText('Update to 2.1.0 failed').click(); await dialog().getByText('2.0.0 was put back and checked').waitFor(); await dialog().getByText(/from the live address is not the one that was built/).first().waitFor(); await shot('5-failed-details'); await dialog().getByRole('button', { name: 'Close' }).click()
await fetch(`${API}/test/break`)

// again, then back
await parent.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '2.1.0'); await parent.getByText('Update to 2.1.0 was successful').waitFor(); await both('2.1.0', 'original', 'the second try works')
await p.getByRole('tab', { name: /Older versions/ }).click(); await p.getByText('Sample Matriculation School').waitFor(); await p.getByText('2.0.0: 1').waitFor(); ok(true, 'the school whose phone still runs 2.0.0 is listed'); await shot('6-schools')
await parent.getByRole('button', { name: 'Roll back' }).click(); await dialog().getByLabel(/^Go back to/).waitFor(); await shot('7-rollback'); await confirm('Roll back now', '2.0.0'); await parent.getByText('Rollback to 2.0.0 was successful').waitFor(); await both('2.0.0', 'original', 'the rollback changed only the Parent Portal')

// planned
const at = new Date(Date.now() + 5.5 * 3600e3 + 26 * 3600e3).toISOString().slice(0, 16)
await bus.getByRole('button', { name: 'UPDATE NOW' }).click(); await dialog().getByLabel('At a set time').check(); await dialog().getByLabel(/^Date and time/).fill(at); await confirm('Schedule', '2.0.0'); await closed(); await bus.getByText('Update to 2.0.0 on').waitFor(); await both('2.0.0', 'original', 'a planned update waits'); await shot('8-scheduled')
await bus.getByRole('button', { name: 'Cancel' }).click(); await confirm('Cancel the update'); await closed(); await bus.getByText('Update to 2.0.0 on').waitFor({ state: 'detached' })
await bus.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '2.0.0'); await bus.getByText('Update to 2.0.0 was successful').waitFor(); await both('2.0.0', '2.0.0', 'the Bus Portal follows only when it is told to')

// the Windows app
ok(!(await (await fetch(`${API}/functions/v1/radx-site/content`)).json()).products[0].releases.length, 'no Windows version is public')
await desk.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '1.0.0-beta.1'); await desk.getByText('Update to 1.0.0-beta.1 failed').waitFor(); await both('2.0.0', '2.0.0', 'a missing installer fails and changes nothing')
await fetch(`${API}/test/file?path=radx-releases/test/beta1.exe`, { method: 'POST', body: 'MZ installer' })
await desk.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '1.0.0-beta.1'); await desk.getByText('Update to 1.0.0-beta.1 was successful').waitFor(); ok((await (await fetch(`${API}/functions/v1/radx-site/content`)).json()).products[0].releases[0].version === '1.0.0-beta.1', 'the Windows version is offered after its download was checked')

await p.getByRole('tab', { name: 'Versions', exact: true }).click(); await shot('9-all'); await p.getByRole('tab', { name: 'Update history' }).click(); await shot('10-history'); await p.getByRole('tab', { name: 'Builds' }).click(); await shot('11-builds')
await p.evaluate(() => localStorage.setItem('radx-control-theme', 'dark')); await go(); await shot('12-dark')
await p.setViewportSize({ width: 390, height: 844 }); await go(); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is cut off on a phone'); await shot('13-phone')
await ctx.addCookies([{ name: 'role', value: 'padmin', url: CC }]); await go(); ok(await parent.getByRole('button', { name: 'Roll back' }).isDisabled() && await p.getByText('Only the RADX Super Admin can publish').isVisible(), 'another admin can only look')
ok(!problems.length, `no error on the page ${problems}`)
await b.close(); console.log('ALL SOFTWARE UPDATE SCREENS PASSED')
