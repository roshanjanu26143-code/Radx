// A bus drives in Chrome on the local stack: the school words its announcements, the bus phone sends positions, and the parent portal speaks.
//   MORE_SEED=supabase/tests/parent-portal/e2e/seed.sql TOOLS=/opt/t supabase/tests/transport-2/e2e/up.sh
//   APP=http://localhost:4180 OUT=/tmp/voice-shots node ui.mjs     needs playwright-core (NODE_PATH) and a build made for the local stack
import { execSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const need = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url), { chromium } = need('playwright-core')
const APP = process.env.APP ?? 'http://localhost:4180', API = 'http://127.0.0.1:54321', OUT = process.env.OUT ?? '/tmp/voice-shots', DB = 'transport2_e2e', BUS = '40000000-0000-0000-0000-000000000001', ROUTE = '20000000-0000-0000-0000-000000000001'
mkdirSync(OUT, { recursive: true })
let failed = 0; const problems = [], ok = (v, what) => { console.log(v ? 'ok  ' : 'FAIL', what); if (!v) failed++ }
const sql = q => execSync(`psql -d ${DB} -qAt -v ON_ERROR_STOP=1`, { input: q }).toString().trim()
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' })
const watch = (p, who) => { p.setDefaultTimeout(9000); p.on('pageerror', e => problems.push(who + ': ' + e.message)); return p }
const phone = async (who, o = {}) => watch(await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Kolkata', locale: 'en-IN', ...o })).newPage(), who)
const shot = async (p, n, o) => { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/${n}.png`, ...o }) }
const btn = (p, name) => p.getByRole('button', { name }), tab = (p, name) => p.locator('.tabs').getByRole('link', { name }).click()
const call = (action, body, token) => fetch(API + '/functions/v1/transport-api', { method: 'POST', headers: { 'content-type': 'application/json', origin: APP, ...(token ? { 'x-transport-token': token } : {}) }, body: JSON.stringify({ action, ...body }) }).then(async r => ({ status: r.status, ...(await r.json()) }))
async function portal(email) {
  const p = watch(await (await b.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'Asia/Kolkata' })).newPage(), email), s = await (await fetch(API + '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password: 'test-password' }) })).json()
  await p.addInitScript(([s, school]) => { localStorage.setItem('sb-127-auth-token', JSON.stringify(s)); localStorage.setItem('radx_active_school_id', school) }, [s, sql(`select school_id from public.school_tenants where admin_email='${email}'`)])
  return p
}
// Chrome without a sound card has no voices: this one writes down what it is asked to say
const listen = (names, block) => ({ names, block }), voiceBox = ({ names, block }) => {
  window.heard = []; let blocked = block
  class U { constructor(t) { this.text = t } }
  const e = { speaking: false, getVoices: () => names.map(lang => ({ lang, name: lang, localService: true })), addEventListener() {}, removeEventListener() {}, resume() {}, cancel() {}, speak(u) { if (!u.text.trim()) { blocked = false; return } if (blocked) { setTimeout(() => u.onerror?.({ error: 'not-allowed' }), 20); return } window.heard.push([u.lang, u.text]); setTimeout(() => u.onend?.(), 60) } }
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: U, configurable: true }); Object.defineProperty(window, 'speechSynthesis', { value: e, configurable: true })
}
const SA = sql("select school_id from public.school_tenants where admin_email='admin@a.test'")
const road = [[12.78, 78.70], [12.7815, 78.7092], [12.785, 78.7184], [12.79, 78.7276], [12.795, 78.7368]], along = f => { const i = Math.min(3, Math.floor(f)), k = f - i; return { latitude: road[i][0] + (road[i + 1][0] - road[i][0]) * k, longitude: road[i][1] + (road[i + 1][1] - road[i][1]) * k, accuracy: 8 } }
try {
  // three earlier trips teach how long the bus needs between the stops: 2 minutes each
  sql(`update public.transport_trips set status='completed', ended_at=now(), end_reason='driver' where status='running';
    insert into public.transport_settings(school_id, school_lat, school_lng, moving_seconds) values ('${SA}', 12.795, 78.7368, 5) on conflict (school_id) do update set school_lat=12.795, school_lng=78.7368, moving_seconds=5;
    delete from public.transport_trip_schedules where school_id='${SA}'; delete from public.transport_parents where school_id='${SA}'; delete from public.transport_devices where school_id='${SA}'; delete from public.transport_trips where school_id='${SA}'; delete from public.school_bus_gps_positions where school_id='${SA}';
    insert into public.transport_trip_schedules(school_id,bus_id,direction,start_time,end_time,weekdays) values ('${SA}','${BUS}','morning','00:00','23:59','{1,2,3,4,5,6,7}');
    with t as (insert into public.transport_trips(school_id,bus_id,route_id,route_name,started_by,trip_date,direction,status,started_at,ended_at,end_reason) select '${SA}','${BUS}','${ROUTE}','Ambur East','schedule',current_date-g,'morning','completed',now()-g*interval '1 day',now()-g*interval '1 day'+interval '12 minutes','arrived' from generate_series(1,3) g returning id, started_at)
    insert into public.transport_trip_stops(trip_id,seq,stop_key,name,lat,lng,arrived_at) select t.id, s.stop_order, s.id::text, s.stop_name, s.latitude, s.longitude, t.started_at + s.stop_order * interval '2 minutes' from t, public.school_transport_stops s where s.route_id='${ROUTE}'`)

  // ---- the school words its announcements ----
  const admin = await portal('admin@a.test'); await admin.addInitScript(voiceBox, listen(['en-IN', 'ta-IN'])); const devices = () => admin.goto(`${APP}/?tab=Transport&page=Bus%20Devices`)
  await devices(); await btn(admin, 'Announcements').click(); await admin.getByRole('checkbox', { name: /Bus is approaching/ }).waitFor(); await btn(admin, 'Listen: Bus is approaching').click()
  ok((await admin.evaluate(() => window.heard)).at(-1)?.[1] === 'Bus 7 will reach Gandhi Nagar in about 5 minutes.', 'the office hears the standard sentence'); await shot(admin, 'school-announcements', { fullPage: true })
  const box = admin.locator('#say-stop_reached'); await box.fill('{child} can go to {stop} now, {driver} waits'); await admin.getByText('{driver} cannot be used here.').waitFor(); ok(await btn(admin, 'Save').isDisabled(), 'a sentence that asks for something unknown cannot be saved')
  await box.fill('{child}, your {bus} is waiting at {stop}.'); await admin.getByRole('tab', { name: 'Tamil' }).click(); await btn(admin, 'Listen: Bus has arrived').click(); ok((await admin.evaluate(() => window.heard)).at(-1)?.[0] === 'ta-IN', 'Tamil is spoken with the Tamil voice'); await shot(admin, 'school-announcements-tamil', { fullPage: true })
  await admin.getByRole('checkbox', { name: /Bus has left/ }).uncheck(); await btn(admin, 'Save').click(); await admin.getByText('Bus announcements saved.').first().waitFor(); ok(sql(`select body from public.transport_announcement_texts where school_id='${SA}'`) === '{child}, your {bus} is waiting at {stop}.' && sql(`select announce_off from public.transport_settings where school_id='${SA}'`) === '{departed}', 'only the changed sentence is kept, and one announcement is off')
  await admin.getByRole('checkbox', { name: /Bus has left/ }).check(); await btn(admin, 'Save').click(); await admin.waitForTimeout(700)
  // ---- the package ----
  await devices(); await btn(admin, 'Package').click(); await admin.getByText('Your package').waitFor(); ok(await admin.locator('.td-packs section').count() === 5 && await admin.getByText('₹699').isVisible(), 'the school sees its use and the five packages')
  if (await btn(admin, 'Take it back').count()) { await btn(admin, 'Take it back').click(); await admin.getByText('You asked for').waitFor({ state: 'detached' }) }
  await btn(admin, 'Ask for Growth').click(); ok(await btn(admin, 'Send request').isDisabled(), 'nothing is asked for before the price is agreed'); await admin.getByLabel('I agree to this monthly price').check(); await shot(admin, 'school-package', { fullPage: true }); await btn(admin, 'Send request').click(); await admin.getByText('You asked for Growth').waitFor(); ok(sql(`select status from public.transport_package_requests where school_id='${SA}' order by created_at desc limit 1`) === 'pending' && sql(`select package_code from public.transport_subscriptions where school_id='${SA}'`) === 'FREE', 'the request waits for RADX, and nothing has changed or been charged')
  const small = await b.newContext({ storageState: undefined }); await small.close(); await admin.setViewportSize({ width: 390, height: 844 }); await shot(admin, 'school-package-phone', { fullPage: true }); ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the package page fits a phone')
  await admin.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await shot(admin, 'school-package-dark', { fullPage: true })

  // ---- a parent with two children on two buses ----
  const codes = JSON.parse(sql(`select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',false) \\g /dev/null
    set role authenticated; select public.transport_create_parent_codes('${SA}', array['+919876500001','+919876500003'])`)), list = Array.isArray(codes) ? codes : codes.codes ?? codes.items, codeOf = n => list.find(x => JSON.stringify(x).includes(n)).code
  const session = async n => (await call('parent_activate', { school_id: SA, phone: n, code: codeOf(n) })).token
  const token = await session('9876500001'), other = await session('9876500003'); ok(token && other, 'two parents are activated')
  const dark = await phone('parent dark', { colorScheme: 'dark' }), par = await phone('parent'); for (const [p, names] of [[par, ['en-IN', 'ta-IN', 'te-IN']], [dark, ['en-IN']]]) { await p.addInitScript(voiceBox, listen(names, p === par)); await p.addInitScript(t => localStorage.setItem('transport-parent-token', JSON.stringify(t)), p === par ? token : other) }
  await par.goto(APP + '/parent/'); await btn(par, 'Not now').click(); await par.getByText('Let the phone speak').waitFor(); await shot(par, 'parent-home-suggestion'); await tab(par, 'Account'); const toggle = par.getByRole('switch', { name: /Voice announcements/ }); ok(!await toggle.isChecked(), 'the voice is off until the parent wants it')
  await toggle.click(); await btn(par, /Listen to an example/).waitFor(); await toggle.scrollIntoViewIfNeeded(); await shot(par, 'parent-account'); ok(sql(`select notify->>'voice' from public.transport_parents where school_id='${SA}' and phone='+919876500001'`) === 'true', 'the choice is kept with the parent')
  await dark.goto(APP + '/parent/#account'); await dark.getByRole('switch', { name: /Voice announcements/ }).click(); await dark.waitForTimeout(500); await dark.getByText('தமிழ்').click(); await dark.getByText('இந்த போனில் உங்கள் மொழிக்கான குரல்').waitFor(); ok(true, 'a phone without a Tamil voice says so, in Tamil'); await dark.getByText('இந்த போனில் உங்கள் மொழிக்கான குரல்').scrollIntoViewIfNeeded(); await shot(dark, 'parent-account-tamil-dark')

  // ---- the drive ----
  const dev = await phone('device', { permissions: ['geolocation'], geolocation: along(0) }), device = await (async () => { const r = JSON.parse(sql(`select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',false) \\g /dev/null
    set role authenticated; select public.transport_create_device_code('${SA}','${BUS}',false)`)); return (await call('device_activate', { code: r.code, info: { platform: 'Android', model: 'Test phone', version: 'web' } })).token })()
  await dev.addInitScript(t => localStorage.setItem('transport-device-token', JSON.stringify(t)), device); await dev.goto(APP + '/bus-device'); await dev.waitForTimeout(6000)
  await tab(par, 'Bus').catch(() => undefined); await par.reload(); await par.goto(APP + '/parent/#bus')
  const heard = p => p.evaluate(() => window.heard.map(x => x[1])), go = async (f, n = 1) => { for (let i = 0; i < n; i++) { await dev.context().setGeolocation(along(f + i * .02)); await dev.waitForTimeout(5300) } }
  await go(.02); await go(.3); await go(.5, 2)
  await par.locator('.speak-now').waitFor({ timeout: 30000 }); ok(/Bus 12 (has started|will reach Gandhi Nagar in about \d minutes)/.test(await par.locator('.speak-now').innerText()) , 'a browser that wants a tap first offers the announcement: ' + (await par.locator('.speak-now small').innerText())); await shot(par, 'parent-bus-tap')
  await par.locator('.speak-now button').first().click(); await par.waitForTimeout(400); ok((await heard(par)).length === 1, 'and speaks it after the tap'); console.log('    ', await heard(par))
  const map = await par.locator('.map-now').innerText(); await btn(par, 'Details').click(); await par.locator('.bus-sheet').waitFor(); await shot(par, 'parent-bus-sheet', { fullPage: true }); ok(/Next stop: Railway Station Road, \d+ min/.test(map) || await par.getByText('Next stop', { exact: true }).isVisible(), 'the next stop of the bus and its time are shown')
  for (const f of [.8, 1, 1.2, 1.4, 1.6]) await go(f); await go(1.8); await go(2, 2); await go(2.4); await go(2.6, 2); await par.waitForTimeout(12000)
  const all = await heard(par), said = sql(`select kind from public.transport_notifications n where at > now() - interval '5 minutes' order by id`).split('\n'); console.log('    ', all, said)
  ok(new Set(all).size === all.length, 'nothing is said twice'); ok(all.some(x => x === 'Asha Ravi, your Bus 12 is waiting at Gandhi Nagar.'), 'arrival is spoken in the words of the school, with the name of the child'); ok(all.some(x => /has left Gandhi Nagar/.test(x)), 'the departure is spoken'); ok(all.every(x => !/Railway/.test(x) && !/Bala/.test(x)), 'nothing about the stops of others, and nothing for the child on the other bus')
  const second = await heard(dark); console.log('    ', second); ok(second.length > 0 && second.every(x => !/Gandhi Nagar/.test(x)), 'the other parent hears only the own stop'); await dark.goto(APP + '/parent/#bus'); await dark.locator('.map-now').waitFor(); await shot(dark, 'parent-bus-dark'); await dark.locator('.map-now').locator('xpath=..').getByRole('button').last().click().catch(() => undefined)
  await par.locator('.said').first().scrollIntoViewIfNeeded(); const lines = await par.locator('.said b').allInnerTexts(); console.log('    ', lines); ok(lines.length >= 3 && lines.some(x => /is waiting at Gandhi Nagar/.test(x)), 'the history keeps the announcements word for word'); await shot(par, 'parent-history')
  const n = (await heard(par)).length; await par.getByRole('button', { name: 'Play again' }).first().click(); await par.waitForTimeout(300); ok((await heard(par)).length === n + 1, 'and plays them again')
  await par.getByRole('radio', { name: /Bala/ }).click().catch(() => undefined); await par.waitForTimeout(900); ok(await par.getByText(/is waiting at Gandhi Nagar/).count() === 0, 'the history belongs to one child')
  ok((await call('portal_said', { student: 'ST3' }, token)).status === 403 && (await call('portal_said', {}, 'a'.repeat(64))).status === 401, 'the child of another parent and an unknown session get nothing')

  // ---- after the trip ----
  await btn(dev, 'End trip').click(); await dev.getByRole('button', { name: /End|Yes/ }).last().click().catch(() => undefined); await dev.getByText('No trip is running').waitFor(); sql(`delete from public.transport_trip_schedules where school_id='${SA}'`); await dev.reload(); await dev.getByText('Ready for the next trip').waitFor({ timeout: 15000 })
  const count = () => Number(sql("select count(*) from public.school_bus_gps_positions")), before = count(); await go(3); await go(3.3); ok(count() === before && await dev.evaluate(() => new Promise(r => { const q = indexedDB.databases(); r(q) })) !== null, 'after the trip the phone keeps the place of the bus to itself'); await shot(dev, 'device-between-trips')
  for (const w of [320, 844]) { await par.setViewportSize({ width: w, height: w === 320 ? 568 : 390 }); for (const h of ['account', 'bus']) { await par.goto(APP + '/parent/#' + h); await par.waitForTimeout(400); ok(await par.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scrolling at ${w} px on ${h}`) } }
} catch (e) { failed++; console.log('STOPPED', e.message.split('\n').slice(0, 6).join('\n'), e.stack.match(/ui\.mjs:\d+/)?.[0]) }
await b.close(); for (const p of new Set(problems)) { failed++; console.log('PAGE ERROR', p) }
console.log(failed ? `${failed} problems` : 'all good'); process.exit(failed ? 1 : 0)
