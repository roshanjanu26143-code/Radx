// Started by run.sh. The Super Admin clicks; the test looks at what the live website and a parent's phone really get.
import { API, b, both, bus, card, CC, closed, confirm, ctx, desk, dialog, go, live, ok, p, parent, problems, publish, send, shot, SITE } from './kit.mjs'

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
await phone.evaluate(() => { dispatchEvent(new Event('online')) }); await phone.getByText('Release 2.0.0').waitFor(); ok(await phoneVersion() === 'original', 'the phone is told and does not change by itself')
await phone.reload(); await phone.getByText('Release 2.0.0').waitFor(); ok(await phoneVersion() === 'original', 'not even when it is opened again')
await phone.getByRole('button', { name: 'Update Now' }).click(); await phone.waitForFunction(() => document.querySelector('meta[name=radx-version]')?.content === '2.0.0'); await phone.getByRole('navigation').waitFor(); ok(true, 'UPDATE NOW on the phone loads the new version, and the parent stays signed in')
ok((await phone.evaluate(() => performance.getEntriesByType('resource').map(r => r.name))).some(u => u.includes('/assets/apps/parent_portal/1aaaaaa-1/')), 'its program comes from the published build')

// a check that fails
const files = await send(2, 'parent_portal', 'Parent Portal: results by subject'); await go(); await publish('parent_portal', '2.1.0', 'Results are grouped by subject.')
await fetch(`${API}/test/break?file=${files.find(f => f.path.startsWith('App-')).path}`); await parent.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '2.1.0')
await parent.getByText('Update to 2.1.0 failed, 2.0.0 is still live').waitFor(); await both('2.0.0', 'original', 'a failed check puts the earlier version back'); await shot('4-failed')
await parent.getByText('Update to 2.1.0 failed').click(); await dialog().getByText('2.0.0 was put back and checked').waitFor(); await dialog().getByText(/from the live address is not the one that was built/).first().waitFor(); await shot('5-failed-details'); await dialog().getByRole('button', { name: 'Close' }).click()
await fetch(`${API}/test/break`)

// again, then back
await parent.getByRole('button', { name: 'UPDATE NOW' }).click(); await confirm('Update now', '2.1.0'); await parent.getByText('Update to 2.1.0 was successful').waitFor(); await both('2.1.0', 'original', 'the second try works')
await p.getByRole('tab', { name: /^Schools/ }).click(); await p.getByText('Sample Matriculation School').first().waitFor(); await p.getByText('2.0.0: 1').waitFor(); ok(true, 'the school whose phone still runs 2.0.0 is listed'); await shot('6-schools')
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
