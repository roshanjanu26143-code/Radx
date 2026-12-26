// Started by run.sh. What the phones see and do: the notice, reminders, a damaged download, a version that does not start,
// chosen schools, a deadline, a bus on its trip, and a version that is taken back.
import { API, b, bus, CC, closed, confirm, ctx, dialog, go, live, ok, p, parent, problems, publish, send, shot, SITE } from './kit.mjs'

const rpc = async (action, params) => { const r = await (await fetch(new URL('/api/rpc', CC), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, params }) })).json(); if (!r.data) throw new Error(r.message); return r.data }
const phones = async f => (await rpc('software.phones', { p_filter: f, p_page: 0 })).rows
const phone = async (path, key, token, extra = {}) => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light', deviceScaleFactor: 2, permissions: ['geolocation'], geolocation: { latitude: 12.9, longitude: 79.1 } }), x = await c.newPage(); x.setDefaultTimeout(20_000); x.on('pageerror', e => console.log('phone:', e.message)); x.on('console', m => m.type() === 'error' && console.log('phone:', m.text()))
  await x.goto(SITE + path); await x.evaluate(e => { for (const [k, v] of Object.entries(e)) localStorage.setItem(k, JSON.stringify(v)) }, { [key]: token.repeat(64), ...extra }); await x.goto(SITE + path); await x.reload(); return x
}
const version = x => x.locator('meta[name=radx-version]').getAttribute('content')
const runs = async (x, v) => { await x.waitForFunction(w => document.querySelector('meta[name=radx-version]')?.content === w, v); await x.locator('main').first().waitFor() }
const wake = x => x.evaluate(() => { dispatchEvent(new Event('online')) }), back = x => x.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
const notice = x => x.getByRole('complementary', { name: /App update|செயலி/ }), snap = (x, n) => process.env.SHOTS && x.waitForTimeout(500).then(() => x.screenshot({ path: `${process.env.SHOTS}/${n}.png` }))
const update = async (c, v) => { await c.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', v); await c.getByText(`Update to ${v} was successful`).waitFor() }
const type = (name, when) => async () => { await dialog().getByRole('radio', { name: new RegExp('^' + name) }).check(); if (when) await dialog().getByLabel('When it is needed').selectOption(when) }

await send(1, 'parent_portal', 'Parent Portal: faster announcements'); await send(1, 'bus_portal', 'Bus Portal: larger buttons'); await go()
const asha = await phone('/parent/', 'transport-parent-token', '1'), ravi = await phone('/parent/', 'transport-parent-token', '4', { 'parent-language': 'ta' })
await asha.getByRole('navigation').waitFor(); await ravi.getByRole('navigation').waitFor()

// ---------- one school first ----------
const oneSchool = async () => { await shot('p1-publish'); await dialog().getByRole('radio', { name: 'Selected schools' }).check(); await dialog().getByRole('button', { name: 'Review' }).click(); await dialog().getByText('Choose at least one school.').waitFor(); await dialog().getByRole('checkbox', { name: /Sample Matriculation/ }).check() }
await publish('parent_portal', '1.0.0', 'Announcements open faster and the bus map is calmer.', Object.assign(oneSchool, { shot: 'p2-review' })); ok(true, 'a missing school is noticed before publishing')
await update(parent, '1.0.0'); await parent.getByText('Offered to 1 school').waitFor(); await shot('p3-rolling-out'); ok(await live('/parent/') === 'original', 'one school first: a new visitor still gets the live version')
await wake(asha); await wake(ravi); await notice(asha).waitFor(); await ravi.waitForTimeout(700); ok(await notice(ravi).count() === 0, 'only the phone of the chosen school is told')
for (const name of ['Update Now', 'Remind Me Later', 'View Release Notes']) ok(await notice(asha).getByRole('button', { name }).isVisible(), `the notice has ${name}`)
await snap(asha, 'p4-notice'); await asha.getByRole('button', { name: 'View Release Notes' }).click(); await asha.getByRole('heading', { name: "What's New" }).waitFor(); await asha.getByText('The bus stays in the middle of the map').waitFor(); await snap(asha, 'p5-whats-new'); await asha.getByRole('button', { name: 'Close', exact: true }).click()

// ---------- later ----------
await notice(asha).getByRole('button', { name: 'Remind Me Later' }).click(); await notice(asha).waitFor({ state: 'detached' }); await asha.reload(); await asha.getByRole('navigation').waitFor(); await asha.waitForTimeout(700); ok(await notice(asha).count() === 0, 'a postponed notice stays away after opening the app again')
ok((await phones({ state: 'later' })).length === 1, 'the Control Center shows the phone as postponed')
await asha.evaluate(() => { const k = 'radx-reminder-parent_portal', m = JSON.parse(localStorage.getItem(k)); m.until -= 25 * 3600e3; localStorage.setItem(k, JSON.stringify(m)) }); await asha.reload(); await notice(asha).waitFor(); ok(true, 'and comes back a day later')

// ---------- a damaged download ----------
await fetch(`${API}/test/break?file=.js`); await notice(asha).getByRole('button', { name: 'Update Now' }).click(); await asha.getByText('The update did not work').waitFor(); await asha.getByText('did not arrive correctly').waitFor(); ok(await version(asha) === 'original', 'a damaged file is refused and the phone keeps its version'); await snap(asha, 'p6-damaged')
await asha.waitForTimeout(300); const f = (await phones({ state: 'failed' }))[0]; ok(f?.error === 'damaged' && f.wants === '1.0.0', 'the Control Center shows the failure with its reason')
await fetch(`${API}/test/break`); await asha.route('**/assets/apps/**', async r => { await new Promise(d => setTimeout(d, 900)); await r.continue() }); await asha.getByRole('button', { name: 'Try again' }).click(); await asha.locator('progress').waitFor(); await asha.waitForTimeout(700); await snap(asha, 'p7-loading')
await runs(asha, '1.0.0'); await asha.getByText('Updated to version 1.0.0').waitFor(); await asha.getByRole('navigation').waitFor(); await snap(asha, 'p8-updated'); ok(true, 'the second try works, the phone says so and the parent stays signed in')
await asha.waitForTimeout(500); ok((await phones({ state: 'current', version: '1.0.0' })).length === 1, 'updated is shown after the phone reported the new version'); await asha.reload(); await runs(asha, '1.0.0'); ok(true, 'the phone keeps it')

// ---------- everyone, in Tamil ----------
await go(); await parent.getByRole('button', { name: 'RELEASE TO EVERYONE' }).click(); await confirm('Update now', '1.0.0'); await parent.getByText('Up to date').waitFor(); ok(await live('/parent/') === '1.0.0', 'released to everyone')
await wake(ravi); await notice(ravi).waitFor(); await ravi.getByRole('button', { name: 'இப்போது புதுப்பி' }).waitFor(); await snap(ravi, 'p9-tamil'); ok(await version(ravi) === 'original', 'the other school is told now, in the language of the parent')

// ---------- a version that does not start ----------
await send(2, 'parent_portal', 'Parent Portal: results by subject', (path, x) => /^App-.*\.js$/.test(path) ? Buffer.from('throw new Error("does not start")') : x); await go()
await publish('parent_portal', '1.1.0', 'Results are grouped by subject.'); await update(parent, '1.1.0'); await wake(asha); await notice(asha).getByRole('button', { name: 'Update Now' }).click()
await asha.getByText('did not start on this phone').waitFor({ timeout: 30_000 }); ok(await version(asha) === '1.0.0', 'a version that does not start is replaced by the one before it'); await asha.getByRole('navigation').waitFor(); await snap(asha, 'p10-put-back')
await asha.waitForTimeout(500); ok((await phones({ state: 'failed' })).some(x => x.error === 'start' && x.version === '1.0.0'), 'and RADX is told'); await go(); await shot('p11-one-failed')
await parent.getByRole('button', { name: 'Roll back' }).click(); await confirm('Roll back now', '1.0.0'); await parent.getByText('Rollback to 1.0.0 was successful').waitFor(); await wake(asha); await notice(asha).waitFor({ state: 'detached' }); ok(true, 'after the rollback nobody is offered it any more')

// ---------- critical and due ----------
await send(3, 'parent_portal', 'Parent Portal: closes a security problem'); await go(); await publish('parent_portal', '1.2.0', 'Closes a security problem in the sign-in.', type('Critical', 'now')); await update(parent, '1.2.0')
await wake(ravi); const due = ravi.locator('dialog[open]'); await due.waitFor(); await snap(ravi, 'p12-due'); ok(await due.getByRole('button').count() === 2, 'a critical update that is due offers only the update and its notes'); await ravi.keyboard.press('Escape'); ok(await due.isVisible(), 'and cannot be closed')
await due.getByRole('button', { name: 'இப்போது புதுப்பி' }).click(); await runs(ravi, '1.2.0'); ok(true, 'it installs')
await asha.reload(); await runs(asha, '1.2.0'); ok(true, 'a phone that is opened after the deadline gets it at once')

// ---------- the bus ----------
const trip = what => fetch(`${API}/functions/v1/transport-api`, { method: 'POST', headers: { 'x-transport-token': 'b'.repeat(64) }, body: JSON.stringify({ action: 'device_trip', do: what, direction: 'morning' }) }).then(r => { if (!r.ok) throw new Error('trip') })
await trip('start'); const driver = await phone('/bus-device', 'transport-device-token', 'b'); await driver.getByRole('button', { name: 'End trip' }).waitFor()
await publish('bus_portal', '1.0.0', 'Closes a security problem in the bus app.', type('Critical', 'now')); await update(bus, '1.0.0')
await wake(driver); await driver.waitForTimeout(4000); ok(await version(driver) === 'original' && await driver.locator('.upd').count() === 0 && await driver.getByRole('button', { name: 'End trip' }).isVisible(), 'a running trip is not interrupted, not even by a critical update that is due'); await snap(driver, 'p13-trip')
ok((await phones({ product: 'bus_portal' }))[0].label === 'Bus 7', 'the Control Center names the bus')
await driver.getByRole('button', { name: 'End trip' }).click(); await driver.locator('dialog[open]').getByRole('button', { name: 'End trip' }).click(); await runs(driver, '1.0.0'); await driver.getByText('No trip is running').waitFor(); ok(true, 'after the trip the bus phone updates by itself')
await send(2, 'bus_portal', 'Bus Portal: trip list'); await go(); await publish('bus_portal', '1.1.0', 'The list of trips is easier to read.', type('Optional')); await update(bus, '1.1.0'); await wake(driver); await driver.getByText('Release 1.1.0').waitFor(); await snap(driver, 'p14-bus-notice'); ok(await version(driver) === '1.0.0', 'an optional update waits for the driver')
await driver.route('**/assets/apps/**', async r => { await new Promise(d => setTimeout(d, 400)); await r.continue() }); await driver.getByRole('button', { name: 'Update Now' }).click(); await driver.locator('progress').waitFor(); await trip('start'); await wake(driver); await driver.getByRole('button', { name: 'End trip' }).waitFor(); await driver.waitForTimeout(5000)
ok(await version(driver) === '1.0.0' && await driver.locator('.upd').count() === 0, 'a trip that starts during the download stops the switch'); await trip('end'); await wake(driver); await runs(driver, '1.1.0'); ok(true, 'which follows when the trip is over')

// ---------- taken back ----------
await send(4, 'parent_portal', 'Parent Portal: new home page'); await go(); await publish('parent_portal', '1.3.0', 'A new home page.', async () => { await dialog().getByRole('radio', { name: 'Selected schools' }).check(); await dialog().getByRole('checkbox', { name: /Sample Matriculation/ }).check() }); await update(parent, '1.3.0'); await wake(asha); await notice(asha).getByRole('button', { name: 'Update Now' }).click(); await runs(asha, '1.3.0')
await p.getByRole('tab', { name: 'Versions', exact: true }).click(); await p.getByRole('button', { name: 'Settings' }).first().click(); await dialog().getByRole('radio', { name: /^Optional/ }).check(); await shot('p15-settings'); await confirm('Save settings'); await closed(); await p.getByRole('button', { name: 'Pause' }).click(); await confirm('Pause'); await closed(); await parent.getByText('Rollout paused').waitFor(); await shot('p16-versions'); ok(true, 'settings and pause')
await p.getByRole('button', { name: 'Take back' }).click(); await confirm('Take back', '1.3.0'); await closed(); await wake(asha); await asha.waitForTimeout(2500); ok(await version(asha) === '1.3.0', 'a version that is taken back does not disturb a parent who is reading'); await back(asha); await runs(asha, '1.2.0'); ok(true, 'the phone goes back when the parent returns to the app')

// ---------- the lists ----------
await go(); await p.getByRole('tab', { name: 'Phones', exact: true }).click(); await p.getByText('Bus 7').waitFor(); await shot('p17-phones'); await p.getByLabel('School', { exact: true }).selectOption({ label: 'Example Public School' }); await p.getByText('Bus 7').waitFor({ state: 'detached' }); ok(true, 'the list is filtered by school')
await p.getByLabel('Status', { exact: true }).selectOption({ label: 'Not reported' }); await p.waitForTimeout(500); ok(!(await p.locator('table').innerText()).includes('On the latest version'), 'and by status'); await p.getByRole('tab', { name: 'Phone history' }).click(); await p.getByText('Result of each version').waitFor(); await p.waitForTimeout(400); await shot('p18-history')
await p.getByRole('tab', { name: /^Schools/ }).click(); await p.getByText('Need the update').first().waitFor(); await shot('p19-schools'); await p.setViewportSize({ width: 390, height: 844 }); for (const t of [/^Schools/, 'Phones', 'Phone history']) { await p.getByRole('tab', { name: t, exact: typeof t === 'string' }).click(); await p.waitForTimeout(300); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${t} fits a phone`) }
ok(!problems.length, `no error on the page ${problems}`)
await b.close(); console.log('ALL PHONE SCREENS PASSED')
