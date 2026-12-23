// Clicks through RADX Control Center and the public website together (start serve.ts and the website first).
//   FIXTURES=<folder with 1.0.0.exe, 1.1.0.exe (signed), 1.2.0-beta.1.exe (unsigned), their .sig files, key.pub, broken.exe, picture.webp> SHOTS=<folder> node flow.mjs
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire(process.cwd() + '/')('playwright-core')
const CC = 'http://127.0.0.1:4900', WEB = 'http://localhost:5175', API = 'http://127.0.0.1:54400/functions/v1/radx-site', F = process.env.FIXTURES, S = process.env.SHOTS
const ok = (c, t) => { if (!c) throw new Error(`FAIL ${t}`); console.log('ok', t) }
const sha = (b) => createHash('sha256').update(b).digest('hex')
const content = async () => (await fetch(`${API}/content`)).json(), product = async () => (await content()).products[0]
const until = async (t, f) => { for (let i = 0; i < 90; i++) { if (await f()) return console.log('ok', t); await new Promise((r) => setTimeout(r, 1000)) } throw new Error(`FAIL ${t}`) }
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] })
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' }); const p = await ctx.newPage(); p.setDefaultTimeout(10000)
const problems = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/status of 400/.test(m.text()) && problems.push(m.text()))
const shot = (n, page = p) => page.screenshot({ path: `${S}/${n}.png`, fullPage: true })
const go = (path) => p.goto(CC + path, { waitUntil: 'networkidle' }), btn = (name, exact = true) => p.getByRole('button', { name, exact }).last(), dialog = () => p.getByRole('dialog')
const confirm = async (label, typed) => { await dialog().getByLabel(/^Reason/).fill('Click-through test'); if (typed) await dialog().getByLabel(/to confirm/).fill(typed); await dialog().getByRole('button', { name: label, exact: true }).click(); await dialog().waitFor({ state: 'detached' }) }
const upload = async (file, sig, label = 'Upload') => { await btn(label).click(); await dialog().getByLabel(/^Installer/).setInputFiles(`${F}/${file}`); if (sig) await dialog().getByLabel(/^Update signature/).setInputFiles(`${F}/${sig}`); await btn('Upload and check').click() }
const create = async (version, channel, file) => {
  await go('/website/versions'); await btn('New version').click(); await dialog().getByLabel(/^Channel/).selectOption(channel); await dialog().getByLabel(/^Version number/).fill(version); await dialog().getByLabel(/^Summary/).fill(`Summary of ${version}`); await confirm('Create draft'); await p.getByRole('heading', { name: `RADX Acadamix ${version}` }).waitFor()
  await upload(file, `${file}.sig`); await dialog().waitFor({ state: 'detached' }); await p.getByText('Matches the RADX key').waitFor()
  await btn('Edit').click(); await dialog().getByLabel(/^Minimum Windows/).fill('Windows 10, 64-bit'); await dialog().getByLabel(/^Tested on/).fill('Windows Server 2022 and 2025'); await confirm('Save')
  await btn('Write notes').click(); await dialog().getByLabel('Note', { exact: true }).fill(`First note of ${version}`); await btn('Add a note').click(); await dialog().getByLabel('Category').nth(1).selectOption('security'); await dialog().getByLabel('Note', { exact: true }).nth(1).fill('Updates are checked before they are installed'); await confirm('Save notes')
  await btn('Move to Testing').click(); await confirm('Move to Testing'); await btn('Publish').waitFor()
}
const id = async () => new URL(p.url()).pathname.split('/').pop()

// Settings and first empty state
ok((await product()).latest === null && (await fetch(`${WEB}/get/acadamix/latest`)).status === 404, 'no file is handed out before a release exists')
await go('/website/downloads'); await p.getByText('There is no Stable download').waitFor()
await go('/website/settings'); await p.getByLabel(/^Public key/).fill(readFileSync(`${F}/key.pub`, 'utf8')); await btn('Save').click(); await confirm('Save'); await p.getByText('Settings saved').waitFor(); console.log('ok the update key is saved')

// First Stable release
await create('1.0.0', 'stable', '1.0.0.exe'); const first = await id()
ok(await btn('Publish').isDisabled() && await p.getByText('Confirm on a Windows computer').isVisible(), 'Stable cannot be published before the signature is confirmed on Windows')
await shot('admin-release-blocked')
ok(!(await product()).releases.length && (await fetch(`${WEB}/acadamix/release-notes/1.0.0`)).status === 404, 'a version in Testing is not public')
await upload('broken.exe', null, 'Replace'); await dialog().getByText('This is not a Windows .exe installer').waitFor(); console.log('ok a file that is not an installer is refused'); await btn('Cancel').click()
await btn('Confirm signature').click(); await confirm('I checked it on Windows'); await btn('Publish').click(); await confirm('Publish now', '1.0.0'); await p.getByText('Latest stable').first().waitFor()
await until('the website offers 1.0.0 within about a minute', async () => (await (await fetch(`${WEB}/download`)).text()).includes(`/get/acadamix/${first}`))
let w = await ctx.newPage(); await w.goto(`${WEB}/download`); const [d] = await Promise.all([w.waitForEvent('download'), w.locator('main').getByRole('link', { name: 'Download for Windows' }).click()])
ok(sha(readFileSync(await d.path())) === sha(readFileSync(`${F}/1.0.0.exe`)) && /\.exe$/.test(d.suggestedFilename()), `the download button gives the uploaded installer (${d.suggestedFilename()})`); await w.close(); w = await ctx.newPage()

// Beta, next Stable, withdrawal
await create('1.2.0-beta.1', 'beta', '1.2.0-beta.1.exe'); await btn('Publish').click(); await confirm('Publish now', '1.2.0-beta.1'); await p.getByText('Latest beta').first().waitFor()
let x = await product(); ok(x.latest.version === '1.0.0' && x.releases.length === 2, 'a Beta is listed but Stable 1.0.0 stays the default'); ok(x.releases.find((r) => r.channel === 'beta').signed === false, 'the unsigned Beta is reported as unsigned')
await create('1.1.0', 'stable', '1.1.0.exe'); const second = await id(); await btn('Confirm signature').click(); await confirm('I checked it on Windows'); await btn('Publish').click(); await confirm('Publish now', '1.1.0'); await p.getByText('Latest stable').first().waitFor(); ok((await product()).latest.version === '1.1.0', '1.1.0 is the latest Stable')
await shot('admin-release-published'); await go('/website/versions'); await shot('admin-versions')
await until('the version history shows all three', async () => { const t = await (await fetch(`${WEB}/acadamix/versions`)).text(); return ['1.0.0', '1.1.0', '1.2.0-beta.1'].every((v) => t.includes(`id="${v}"`)) })
for (const [path, name] of [['/download', 'web-download'], ['/acadamix/download', 'web-product-download'], ['/acadamix/versions', 'web-versions'], ['/acadamix/release-notes', 'web-notes'], ['/support', 'web-support']]) { await w.goto(WEB + path); await w.reload(); await w.waitForTimeout(500); await shot(name, w) }
await go(`/website/versions/${second}`); await btn('Withdraw').click(); await dialog().getByLabel(/^Message for users/).fill('Use 1.0.0'); await dialog().getByLabel(/unsafe/).check(); await confirm('Withdraw', '1.1.0'); await p.getByText('can never be restored').waitFor()
ok((await product()).latest.version === '1.0.0' && (await fetch(`${WEB}/get/acadamix/${second}`)).status === 410, 'the withdrawn version cannot be downloaded and 1.0.0 is offered again'); ok(!(await (await fetch(`${WEB}/acadamix/versions`)).text()).includes('1.1.0') && (await fetch(`${WEB}/acadamix/release-notes/1.1.0`)).status === 404, 'it is gone from the website at once'); ok(!(await p.getByRole('button', { name: 'Restore' }).count()), 'an unsafe version cannot be restored')

// Channels, analytics, history, content
await go('/website/channels'); await btn('Add tester').click(); await dialog().getByLabel(/^Name/).fill('Green Valley School'); await confirm('Create code').catch(() => {}); await p.getByText('It is shown only now').waitFor(); console.log('ok a tester code is shown once'); await btn('I saved it').click()
await go('/website/analytics'); await p.getByText('Downloads by day').waitFor(); await shot('admin-analytics'); await go('/website/history'); await p.getByText('Click-through test').first().waitFor(); await shot('admin-history')
await go('/website/content/home'); await p.getByLabel('Title', { exact: true }).nth(2).fill('One school, one shared system'); await btn('Save draft').click(); await confirm('Save draft'); ok(!JSON.stringify(await content()).includes('one shared system'), 'a saved draft is not public')
await p.getByRole('button', { name: 'Choose' }).first().click(); await dialog().getByLabel(/^Add a picture/).setInputFiles(`${F}/picture.webp`); await p.getByText('Picture added').waitFor(); await btn('Save draft').click(); await confirm('Save draft'); await shot('admin-content')
await btn('Publish').click(); await confirm('Publish'); ok(JSON.stringify(await content()).includes('one shared system'), 'the published page has the new text')
await until('the home page shows the new text and picture', async () => { const t = await (await fetch(`${WEB}/`)).text(); return t.includes('one shared system') && t.includes('radx-website') }); await w.goto(WEB); await w.waitForTimeout(1500); ok(await w.locator('.hero img').first().evaluate((i) => i.complete && i.naturalWidth > 0), 'the uploaded picture loads on the website')
await go('/website/products'); await p.getByLabel('Status of Transport management').selectOption('beta'); await btn('Save').click(); await confirm('Save and show'); ok((await product()).features.find((f) => f.key === 'transport').status === 'beta', 'a feature status can be changed'); await shot('admin-product')

// Contact form
await w.goto(`${WEB}/support#contact`); await w.getByLabel('Name').fill('Test Person'); await w.getByLabel('Email').fill('test@example.com'); await w.getByLabel('Message').fill('I would like to know more about the app.'); await w.getByRole('button', { name: 'Send message' }).click(); await w.getByText('Your message was sent').waitFor(); console.log('ok the contact form is answered with a reference')
await go('/requests'); await p.getByText('Test Person').first().waitFor(); console.log('ok the message is in Requests')

// A second product
const page = async (path) => { const r = await fetch(WEB + path, { redirect: 'manual' }); return { status: r.status, to: r.headers.get('location'), text: await r.text() } }
ok((await page('/')).text.includes('RADX Sample Two') && (await page('/products')).text.includes('href="/sample-two"') && (await page('/download')).text.includes('RADX Sample Two'), 'a second product is on the home page, the product list and the download centre')
ok((await page('/sample-two')).text.includes('First area') && !(await page('/sample-two')).text.includes('class="plans"') && (await page('/acadamix')).text.includes('School records are private records'), 'it has its own page without the texts and prices of Acadamix')
ok(!(await page('/sample-two/versions')).text.includes('1.0.0') && (await page('/sample-two/release-notes/1.0.0')).status === 404 && (await fetch(`${WEB}/get/sample-two/${first}`)).status === 404, 'versions and installers of Acadamix are not mixed into it')
ok((await page('/no-such-product')).status === 404 && (await page('/no-such-product/download')).status === 404 && (await page('/release-notes')).to?.endsWith('/acadamix/release-notes'), 'an unknown product is not found and the old address still leads to the notes')
for (const [path, name] of [['/', 'web-home-two'], ['/products', 'web-products'], ['/sample-two', 'web-sample-two'], ['/acadamix', 'web-acadamix'], ['/download', 'web-download-two']]) { await w.goto(WEB + path); await w.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)) } scrollTo(0, 0) }); await w.waitForTimeout(500); await shot(name, w) }

// Another administrator
await ctx.addCookies([{ name: 'role', value: 'padmin', url: CC }]); await go(`/website/versions/${first}`); ok(await p.getByText('Only the RADX Super Admin can create').isVisible() && !(await p.getByRole('button', { name: /Withdraw|Deprecate|Edit/ }).count()), 'another administrator sees no release controls')
const r = await p.evaluate((i) => fetch('/api/rpc', { method: 'POST', body: JSON.stringify({ action: 'releases.action', params: { p_action: 'withdraw', p_params: { id: i }, p_reason: 'trying it anyway' } }) }).then((x) => x.status), first); ok(r === 403 && (await product()).latest.version === '1.0.0', 'the server refuses it as well')
const dark = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); const n = await dark.newPage(); await n.goto(`${WEB}/acadamix`); ok(await n.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(255, 255, 255)' && !(await n.getByRole('button', { name: /theme|light and dark/i }).count()), 'the website has one fixed look, also on a computer in dark mode')
await n.getByLabel(/light and dark theme of the app/).fill('20'); ok(await n.locator('.compare').evaluate((e) => e.style.getPropertyValue('--at')) === '20%', 'the light and dark theme of the app can be compared')
await n.getByRole('button', { name: 'Pay by year' }).click(); const yearly = (await content()).plans.plans.find((q) => q.code === 'PRO').prices.find((q) => q.interval === 'yearly').net_paise; ok(await n.getByText(`₹${(yearly / 100).toLocaleString('en-IN')}`, { exact: true }).isVisible(), 'the yearly prices come from Subscription Management')
await n.goto(`${WEB}/acadamix/pricing`); ok(await n.getByRole('row', { name: /^Exam schedule/ }).isVisible() && (await page('/sample-two/pricing')).status === 404, 'all plans can be compared, and a product without prices has no price page'); await n.getByRole('link', { name: 'Ask for Pro' }).click(); await n.waitForURL(/support/); ok(await n.getByLabel('What is it about?').inputValue() === 'Plans and prices', 'a question about a plan opens the form with the right subject')
ok(problems.filter((m) => !/403/.test(m)).length === 0, `no errors in the browser ${problems.filter((m) => !/403/.test(m)).join(' | ')}`)
console.log('ALL CLICK-THROUGH TESTS PASSED'); await b.close()
