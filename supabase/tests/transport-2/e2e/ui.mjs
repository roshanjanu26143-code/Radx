// Drives the real portal, the bus device app and the parent app in Chrome on the local stack (up.sh). The GPS of the browser is set by this test.
//   APP=http://127.0.0.1:4180 OUT=/tmp/shots node ui.mjs      Needs playwright-core and jsqr (NODE_PATH) and a build made for the local stack
import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
const need = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url), { chromium } = need('playwright-core')
const APP = process.env.APP ?? 'http://127.0.0.1:4180', API = 'http://127.0.0.1:54321', OUT = process.env.OUT ?? '/tmp/transport-shots', DB = 'transport2_e2e'
mkdirSync(OUT, { recursive: true })
let failed = 0; const problems = [], ok = (v, what) => { console.log(v ? 'ok  ' : 'FAIL', what); if (!v) failed++ }
const sql = q => execSync(`psql -d ${DB} -qAt`, { input: q }).toString().trim()
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' })
const watch = (p, who) => { p.setDefaultTimeout(9000); p.on('pageerror', e => problems.push(who + ': ' + e.message)); return p }
const phone = async (who, o = {}) => watch(await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Kolkata', ...o })).newPage(), who)
const shot = (p, n, o) => p.screenshot({ path: `${OUT}/${n}.png`, ...o })
async function portal(email) {
  const p = watch(await (await b.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'Asia/Kolkata' })).newPage(), email), s = await (await fetch(API + '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password: 'test-password' }) })).json()
  const school = sql(`select school_id from public.school_tenants where admin_email='${email}' union select school_id from public.school_user_roles where email='${email}'`)
  await p.addInitScript(([s, school]) => { localStorage.setItem('sb-127-auth-token', JSON.stringify(s)); localStorage.setItem('radx_active_school_id', school) }, [s, school])
  return p
}
const open = (p, page) => p.goto(`${APP}/?tab=Transport&page=${encodeURIComponent(page)}`), btn = (p, name) => p.getByRole('button', { name })
const readQr = async (p, sel) => { const src = await p.locator(sel).getAttribute('src'), px = await p.evaluate(async s => { const i = new Image(); i.src = s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [c.width, c.height, Array.from(x.getImageData(0, 0, c.width, c.height).data)] }, src); return need('jsqr')(Uint8ClampedArray.from(px[2]), px[0], px[1])?.data }
const local = u => u.replace(/^https:\/\/radx-(os|parents|bus)\.vercel\.app/, APP)
const call = (action, body, token) => fetch(API + '/functions/v1/transport-api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-transport-token': token } : {}) }, body: JSON.stringify({ action, ...body }) }).then(async r => ({ status: r.status, ...(await r.json()) }))
// answers in place of the routing service: straight lines between the places, with a turn half way
const asked = [], router = createServer((q, a) => {
  const u = new URL(q.url, 'http://x'), at = u.searchParams.get('waypoints').split('|').map(x => x.split(',').map(Number)), legs = at.slice(1).map((e, i) => [at[i], e]); asked.push(u.searchParams)
  const step = (from_index, type, text) => ({ from_index, to_index: from_index + 1, distance: 1, time: 1, instruction: { type, text } })
  a.setHeader('content-type', 'application/json'); a.end(JSON.stringify({ features: [{ geometry: { type: 'MultiLineString', coordinates: legs.map(([p, e]) => [[p[1], p[0]], [(p[1] + e[1]) / 2, (p[0] + e[0]) / 2], [e[1], e[0]]]) }, properties: { distance: 4000, time: 600, legs: legs.map(() => ({ steps: [step(0, 'StartAt', 'Drive.'), step(1, 'Right', 'Turn right onto Test Road.'), step(2, 'DestinationReached', 'Arrived.')] })) } }] }))
}).listen(54399, '127.0.0.1'); router.unref()
const road = [[12.78, 78.70], [12.7815, 78.7092], [12.785, 78.7184], [12.79, 78.7276], [12.795, 78.7368]]
try {
  const admin = await portal('admin@a.test')
  // ---- management: rules, planned trips, QR ----
  await open(admin, 'Bus Devices'); await admin.getByText('TN 23 BB 1988').waitFor(); await shot(admin, 'portal-1-list')
  await btn(admin, 'Tracking rules').click(); await admin.getByLabel('Coordinates of the school').fill('12.795, 78.7368'); await admin.getByLabel('Send while driving every').fill('5'); await shot(admin, 'portal-2-rules', { fullPage: true }); await btn(admin, 'Save').click()
  await admin.getByRole('row', { name: /TN 23 BB 1988/ }).getByRole('button').click(); await btn(admin, 'Plan trips').click()
  const now = new Date(Date.now() + 5.5 * 3600e3), hm = m => { const t = new Date(now.getTime() + m * 60e3); return t.toISOString().slice(11, 16) }
  await admin.getByLabel('Leaves at').fill(hm(-5)); await admin.getByLabel('Ends by').fill(hm(60) < hm(-5) ? '23:59' : hm(60)); for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) { const x = btn(admin, d); if (await x.getAttribute('aria-pressed') === 'false') await x.click() }
  sql(`update public.school_transport_stops set pickup_time = '${hm(1)}'::time + (stop_order - 1) * interval '1 minute' where route_id = '20000000-0000-0000-0000-000000000001'`)
  await btn(admin, 'Save planned trips').click(); await admin.getByText('Every day').waitFor(); ok(true, 'management plans a trip and the place of the school')
  await btn(admin, 'Show activation QR').click(); await admin.locator('.td-qr img').waitFor(); await shot(admin, 'portal-3-qr'); const link = await readQr(admin, '.td-qr img'); ok(/\/bus-device#activate=[0-9a-f]{64}$/.test(link), 'the QR on the screen can be read and names /bus-device')

  // ---- bus device ----
  const at = ([a, o]) => ({ latitude: a, longitude: o, accuracy: 8 }), dev = await phone('device', { permissions: ['geolocation'], geolocation: at(road[0]) }), move = p => dev.context().setGeolocation(at(p))
  await dev.goto(APP + '/bus-device'); await dev.getByText('Connect this phone to a bus').waitFor(); await shot(dev, 'device-1-start')
  await dev.goto(local(link)); await dev.getByText('Bus 12').waitFor(); ok(await dev.getByText('TN 23 BB 1988').isVisible() && await dev.getByText('Green Valley Public School').isVisible(), 'the QR names school and bus by itself'); ok(!dev.url().includes('activate'), 'the activation code leaves the address bar'); await shot(dev, 'device-2-confirm')
  await btn(dev, 'Activate this phone').click(); await dev.getByText('This phone is activated').waitFor(); ok(true, 'the device activates')
  await admin.getByText('The phone is activated.').waitFor({ timeout: 20000 }); await btn(admin, 'Done').click(); ok(true, 'the portal notices the activation')
  ok((await call('device_activate', { code: link.split('=')[1] })).status === 410, 'the same QR cannot be used twice')
  await dev.reload(); await btn(dev, 'Crew').click(); await dev.getByText('Murugan K').waitFor(); ok(await dev.getByRole('link', { name: 'Call Murugan K' }).isVisible(), 'the crew can be called from the bus'); await shot(dev, 'device-3-crew'); await btn(dev, 'Stops').click(); await dev.getByRole('cell', { name: 'Gandhi Nagar' }).waitFor(); await shot(dev, 'device-3-stops'); await btn(dev, 'Phone').click(); await dev.getByText('Is this phone ready?').waitFor(); await shot(dev, 'device-3-phone'); await btn(dev, 'Trip').click(); ok(true, 'the device stays registered after a restart, without a login'); await btn(dev, 'Start morning trip').waitFor(); await shot(dev, 'device-3-ready', { fullPage: true })

  // ---- parent ----
  await open(admin, 'Parent Access'); await admin.getByText('Ravi Kumar').waitFor(); ok(await admin.getByText('1 student has no usable mobile number').isVisible(), 'the office sees who has no usable number')
  await admin.getByLabel('Choose Ravi Kumar').check(); await admin.getByLabel('Choose Latha Mohan').check(); await shot(admin, 'portal-4-parents'); await btn(admin, 'Make 2 codes').click(); await admin.getByText('Shown only now').waitFor(); await admin.waitForTimeout(700); await shot(admin, 'portal-5-codes')
  const codeOf = n => admin.getByRole('row', { name: new RegExp(n) }).locator('.td-code').innerText(), code = await codeOf('Ravi Kumar'), code3 = await codeOf('Latha Mohan')
  await btn(admin, 'Done').click(); await btn(admin, 'School QR').click(); await admin.locator('.td-qr img').waitFor(); const schoolLink = await readQr(admin, '.td-qr img')
  const par = await phone('parent'); await par.goto(APP + '/parent-transport'); await par.getByText('Your child’s school, on your phone').waitFor(); await shot(par, 'parent-1-start')
  await par.goto(local(schoolLink)); await par.getByText('Is this your child’s school?').waitFor(); ok(await par.getByText('Green Valley Public School').isVisible(), 'the school QR names the school by itself'); await shot(par, 'parent-2-school'); await btn(par, 'Yes, continue').click()
  await par.getByLabel('Mobile number').fill('98765 00001'); await btn(par, 'Continue').click(); await par.getByLabel('Access code').fill('AAAABBBB'); await btn(par, 'Activate this phone').click(); await par.getByText('is not right').waitFor(); ok(true, 'a wrong code is refused')
  await par.getByLabel('Access code').fill(code); await shot(par, 'parent-3-code'); await btn(par, 'Activate this phone').click(); await btn(par, 'Open the portal').click(); await par.locator('.id-card').first().waitFor(); await par.locator('.tabs').getByText('Bus').click()
  await par.getByRole('radio', { name: /Asha/ }).waitFor(); ok(await par.getByRole('radio', { name: /Bala/ }).isVisible(), 'both children of the parent appear, by themselves'); await par.getByRole('button', { name: 'Details' }).click(); await par.getByText('TN 23 BB 1988').waitFor(); await par.getByText('Morning trip').first().waitFor(); ok(await par.locator('.bus-pin').count() === 0 && await par.getByText('Murugan K').isVisible() && await par.getByText('Selvi R').isVisible() && await par.getByRole('link', { name: 'Call Murugan K' }).getAttribute('href') === 'tel:9000000009', 'before the trip: bus, driver, cleaner and a call button, and no bus on the map'); await par.waitForTimeout(600); await shot(par, 'parent-4-before', { fullPage: true })
  const school = sql("select school_id from public.school_tenants where admin_email='admin@a.test'"), other = await call('parent_activate', { school_id: school, phone: '9876500003', code: code3 }), token = await par.evaluate(() => JSON.parse(localStorage.getItem('transport-parent-token')))
  ok((await call('parent_live', { student: 'ST3' }, token)).status === 403, 'the child of another parent is refused'); ok((await call('parent_live', { student: 'ST1' }, other.token)).status === 403, 'and the other way round')
  ok((await call('parent_home', {}, 'a'.repeat(64))).status === 401 && (await call('parent_home', {})).status === 401, 'without a session nothing is shown'); ok((await call('device_state', {}, token)).status === 401, 'a parent session is no device'); ok((await call('send_push', {})).status === 403, 'only the scheduler can start the sender')
  ok((await call('parent_login', { school_id: school, phone: '9876500004', password: '' })).status === 400, 'a number alone never signs in')

  // ---- the drive: 4 km, the trip starts by itself ----
  const along = f => { const i = Math.min(3, Math.floor(f)), k = f - i; return [road[i][0] + (road[i + 1][0] - road[i][0]) * k, road[i][1] + (road[i + 1][1] - road[i][1]) * k] }
  await dev.waitForTimeout(1500)
  for (const f of [.3, .6]) { await move(along(f)); await dev.waitForTimeout(5300) }
  await dev.getByText('End trip').waitFor({ timeout: 15000 }); ok(true, 'the planned trip starts by itself when the bus drives off')
  await par.getByText('GPS connected').waitFor({ timeout: 30000 }); ok(true, 'the parent sees the bus live'); await par.locator('.tabs').getByText('Home').click(); await par.locator('.today.live').waitFor(); ok(true, 'Home says that the bus is on its way'); await par.waitForTimeout(500); await shot(par, 'parent-5-home', { fullPage: true }); await par.locator('.today.live').click(); await par.locator('.bus-pin').waitFor(); ok(await par.locator('.stops').count() === 0 && await par.locator('.bus-map').evaluate(e => Math.abs(e.getBoundingClientRect().bottom - document.querySelector('.tabs').getBoundingClientRect().top) < 2), 'the map has the whole screen first'); await par.locator('.map-now').getByRole('button', { name: 'Details' }).click()
  await dev.locator('.tabs').getByText('Map').click(); await dev.locator('.bus-pin').waitFor(); ok(await dev.locator('.map-next').innerText().then(x => x.includes('Next stop')) && await dev.locator('.stop-pin, .place').count() > 2 && await dev.locator('.field').count() === 0, 'the bus phone shows the map alone, with the bus, the stops and the next one'); await dev.getByText('Turn right onto Test Road.').waitFor(); const first = asked[0].get('waypoints').split('|'); ok(asked.every(x => x.get('mode') === 'bus') && first.length === 5 && first[0] === '12.78090,78.70552' && await dev.locator('.map-road').innerText().then(x => /km, \d+ min by road/.test(x)), 'the driver sees the road for a bus from here through the stops that are left, and the next turn: ' + first.join(' ')); const n = asked.length; await shot(dev, 'device-4-map');
  await dev.locator('.map-road').click(); await dev.getByText('Possible roads').waitFor(); await btn(dev, 'Open Google Maps').click(); const links = await dev.locator('.map-go a').evaluateAll(l => l.map(a => new URL(a.href))), all = links[0].searchParams, one = links[1].searchParams
  ok(links.every(u => u.origin + u.pathname === 'https://www.google.com/maps/dir/') && all.get('waypoints') === '12.781500,78.709200|12.785000,78.718400|12.790000,78.727600' && all.get('destination') === '12.795000,78.736800' && all.get('dir_action') === 'navigate' && one.get('destination') === '12.781500,78.709200' && !one.has('waypoints') && !all.has('origin'), 'Google Maps opens with the stops ahead, or with the possible roads to the next one: ' + links.join(' ')); ok(await dev.getByText('Parents do not see the bus move').isVisible(), 'the driver knows what happens to the location meanwhile'); await shot(dev, 'device-4-google'); await dev.locator('.map-go .icon-btn').click(); await dev.locator('.map-say').click(); await dev.getByText('End trip').waitFor()
  // offline: positions are kept and sent later
  const count = () => Number(sql("select count(*) from public.school_bus_gps_positions")), before = count()
  await dev.context().setOffline(true); await dev.locator('.tabs').getByText('Map').click(); await dev.locator('.map-turn').waitFor(); ok(asked.length === n, 'the road and the next turn stay on the phone without internet, and are not asked for again'); await dev.locator('.tabs').getByText('Trip').click(); for (const f of [.8, 1, 1.2, 1.5]) { await move(along(f)); await dev.waitForTimeout(5200) }
  await dev.getByText('Saving offline').waitFor(); ok(count() === before && /[1-9]\d* waiting/.test(await dev.locator('.live').innerText()), 'without internet positions wait in the phone'); await shot(dev, 'device-4-offline')
  await dev.context().setOffline(false); await dev.getByText('All sent').waitFor({ timeout: 20000 }); ok(count() >= before + 4, 'and are sent when the internet is back, with their own times')
  ok(sql("select count(*) from public.transport_trip_stops where name='Railway Station Road' and arrived_at is not null") === '1', 'a stop passed while offline is still noticed')
  await par.waitForTimeout(16000); await shot(par, 'parent-5-live', { fullPage: true });   ok(await par.locator('.stops').getByText('Railway Station Road').isVisible() && await par.locator('.bus-pin').count() === 1, 'the full map shows the bus, its stops and the child’s stop')
  await shot(dev, 'device-5-trip', { fullPage: true }); for (const [n, w, h] of [['small', 320, 568], ['sideways', 844, 390], ['tablet', 1180, 820]]) { await dev.setViewportSize({ width: w, height: h }); await dev.waitForTimeout(250); await shot(dev, 'device-5-' + n); const r = await dev.evaluate(() => { const e = document.querySelector('.act .btn').getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth, e.top >= 0 && e.bottom <= innerHeight] }); ok(r[0] && r[1], `the bus screen fits ${w} x ${h}, with End trip in sight`) } await dev.setViewportSize({ width: 390, height: 844 }); await dev.emulateMedia({ colorScheme: 'dark' }); await dev.waitForTimeout(300); await shot(dev, 'device-6-dark'); await par.emulateMedia({ colorScheme: 'dark' }); await par.waitForTimeout(300); await shot(par, 'parent-8-dark-map', { fullPage: true }); await par.emulateMedia({ colorScheme: 'light' })
  await open(admin, 'Bus Devices'); await admin.getByText('Morning trip').waitFor(); await admin.getByRole('row', { name: /TN 23 BB 1988/ }).getByRole('button').click(); await admin.getByText('With the screen off').waitFor(); await admin.waitForTimeout(700); await shot(admin, 'portal-6-bus', { fullPage: true }); ok(true, 'management sees device health and the running trip')
  await open(admin, 'Live tracking'); await admin.locator('.tm-pin').first().waitFor(); ok(true, 'the existing Live tracking page shows the phone as before')
  sql("update public.transport_trips set started_at = started_at - interval '4 minutes' where status = 'running'")   // the school counts as reached only after the first minutes of a trip, and this test drives fast
  for (const f of [1.8, 2]) { await move(along(f)); await dev.waitForTimeout(5200) }
  await par.getByRole('heading', { name: 'The bus reached your stop' }).waitFor({ timeout: 20000 }); ok(await par.locator('.timeline li.here').textContent().then(x => x.includes('Reached the pickup stop')), 'the parent sees that the bus reached the own stop'); await shot(par, 'parent-7-reached')
  for (const f of [2.4, 2.8, 3, 3.3, 3.65, 4]) { await move(along(f)); await dev.waitForTimeout(5200) }
  await dev.getByText('No trip is running').waitFor({ timeout: 20000 }); ok(sql("select end_reason from public.transport_trips order by started_at desc limit 1") === 'arrived', 'the trip ends by itself at the school')
  await par.getByText('The bus reached school').waitFor({ timeout: 30000 }); await shot(par, 'parent-9-done', { fullPage: true }); await par.goto(APP + '/parent/#notices'); await par.getByRole('tab', { name: /Bus and results/ }).click(); await par.getByText(/has started/).first().waitFor(); await par.waitForTimeout(400); await shot(par, 'parent-10-alerts'); ok(await par.getByText(/reached Gandhi Nagar/).isVisible(), 'the parent was told about the start and the own stop')
  await par.locator('.tabs').getByText('Account').click(); await par.waitForTimeout(300); await shot(par, 'parent-11-account', { fullPage: true })
  ok((await call('parent_live', { student: 'ST1' }, token)).position == null, 'after the trip the place of the bus is no longer shared')

  // ---- taking access away ----
  await open(admin, 'Parent Access'); await admin.getByRole('row', { name: /Ravi Kumar/ }).getByRole('button', { name: 'View' }).click(); await btn(admin, 'Revoke access').click(); await btn(admin, 'Revoke access').click(); await admin.getByText('Revoked', { exact: true }).waitFor()
  await par.reload(); await par.getByLabel('Mobile number').waitFor(); ok(true, 'revoked access signs the parent out')
  await open(admin, 'Bus Devices'); await admin.getByRole('row', { name: /TN 23 BB 1988/ }).getByRole('button').click(); await btn(admin, 'Replace device').click(); await btn(admin, 'Show QR for the new phone').click(); await admin.locator('.td-qr img').waitFor(); const second = await readQr(admin, '.td-qr img')
  const dev2 = await phone('device 2', { permissions: ['geolocation'], geolocation: at(road[4]) }); await dev2.goto(local(second)); await dev2.getByText('will stop sending its location').waitFor(); await btn(dev2, 'Activate this phone').click(); await dev2.getByText('This phone is activated').waitFor()
  await dev.getByText('Another device has taken over this bus').waitFor({ timeout: 70000 }); ok(await dev.evaluate(() => localStorage.getItem('transport-device-token')) === null, 'a replaced phone stops and forgets its key'); await shot(dev, 'device-7-replaced')
  await admin.getByText('The phone is activated.').waitFor({ timeout: 20000 }); await btn(admin, 'Done').click(); await btn(admin, 'Revoke device').click(); await admin.getByLabel('Reason').fill('Phone lost'); await btn(admin, 'Revoke device').click(); await dev2.getByText('has switched this device off').waitFor({ timeout: 70000 }); ok(true, 'a revoked phone stops')

  // ---- who may open the pages ----
  const b2 = await portal('admin@b.test'); await open(b2, 'Bus Devices'); await b2.getByText('TN 23 ZZ 9999').waitFor(); ok(await b2.getByText('TN 23 BB 1988').count() === 0, 'another school sees only its own buses')
  const cash = await portal('cash@a.test'); await open(cash, 'Parent Access'); await cash.waitForTimeout(2500); ok(await cash.getByText('Ravi Kumar').count() === 0, 'a login without the page cannot open Parent access')
  const wide = await phone('small', { viewport: { width: 320, height: 640 } }); for (const u of ['/bus-device', '/parent-transport']) { await wide.goto(APP + u); await wide.waitForTimeout(500); ok(await wide.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling at 320 px on ' + u) }
  // the pages that were there before
  for (const [u, t] of [['/teacher-attendance', /Classroom link or code/i], ['/parent-notifications', /notification/i], ['/qr-attendance?token=x', /Scan the classroom QR/i], ['/', /Log in|Sign in/i]]) { const old = await phone('old ' + u); await old.goto(APP + u); await old.getByText(t).first().waitFor(); ok(true, u + ' still opens') }
  for (const g of ['Routes', 'Buses', 'Students', 'Live tracking']) { await open(admin, g); await admin.locator('.workspace-panel h2').first().waitFor(); ok(await admin.getByText('Try again').count() === 0, 'Transport, ' + g + ' still works') }
  // offline start through the service worker
  const off = await phone('offline'); await off.goto(APP + '/parent/'); await off.evaluate(() => navigator.serviceWorker.ready); await off.waitForTimeout(1500); await off.reload(); await off.waitForTimeout(500); await off.context().setOffline(true); await off.reload(); await off.getByText('Your child’s school, on your phone').waitFor(); ok(true, 'the installed app opens without internet')
} catch (e) { failed++; console.log('STOPPED', e.message.split('\n').slice(0, 6).join('\n'), e.stack.match(/ui\.mjs:\d+/)?.[0]) }
await b.close(); for (const p of new Set(problems)) { failed++; console.log('PAGE ERROR', p) }
console.log(failed ? `${failed} problems` : 'all good'); process.exit(failed ? 1 : 0)
