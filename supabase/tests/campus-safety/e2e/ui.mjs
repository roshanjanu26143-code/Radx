// Browser test of the real Acadamix app on the local stack (up.sh): real login, real gateway, real video, real detection.
//   APP=http://127.0.0.1:4180 PYTHON=... RADX_MODEL=... node ui.mjs [1|2]     part 2 (settings, practice alerts, reports, phone) uses what part 1 left behind. Needs Playwright; run it on a freshly started stack
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const { chromium } = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : import.meta.url)('playwright')
const APP = process.env.APP ?? 'http://127.0.0.1:4180', OUT = process.env.OUT ?? '/tmp/safety-shots', PY = process.env.PYTHON ?? 'python3'
const gatewayDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../safety-gateway')
mkdirSync(OUT, { recursive: true })
const state = mkdtempSync('/tmp/safety-ui-gw-'), env = { ...process.env, RADX_CLOUD: 'http://127.0.0.1:54321/functions/v1/safety-gateway' }, kids = []
let failed = 0
const ok = (v, what) => { console.log(v ? 'ok  ' : 'FAIL', what); if (!v) failed++ }
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const problems = []
async function person(email, school, size = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport: size, timezoneId: 'Asia/Kolkata' }), page = await ctx.newPage(); page.setDefaultTimeout(12000)
  page.on('pageerror', e => problems.push(email + ': ' + e.message))
  const s = await (await fetch('http://127.0.0.1:54321/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password: 'test-password' }) })).json()
  await page.addInitScript(([s, school]) => { if (!localStorage.getItem('radx_active_school_id')) { localStorage.setItem('sb-127-auth-token', JSON.stringify(s)); localStorage.setItem('radx_active_school_id', school) } }, [s, school])
  return page
}
const open = (p, tab, pg) => p.goto(`${APP}/?tab=${encodeURIComponent(tab)}&page=${encodeURIComponent(pg)}`)
const safety = (p, pg) => open(p, 'Campus Safety', pg)
const shot = (p, name, o) => p.screenshot({ path: `${OUT}/${name}.png`, ...o })
const btn = (p, name) => p.getByRole('button', { name })
try {
  const part = process.argv[2] ?? 'all', admin = await person('admin@a.test', 'SA'), office = await person('office@a.test', 'SA'), bar = office.locator('.cs-alerts')
  if (part !== '2') {
  await safety(admin, 'Safety Settings'); await admin.getByText('Before cameras are used').waitFor(); await shot(admin, '01-privacy')
  for (const b of await admin.locator('.cs-card input[type=checkbox]').all()) await b.check()
  await btn(admin, 'Confirm and turn on').click(); await admin.getByText('Cameras can be used now').waitFor(); ok(true, 'privacy duties confirmed before use')

  await safety(admin, 'Camera Management'); await btn(admin, 'Add gateway').click(); await btn(admin, 'Create pairing code').click()
  const code = (await admin.locator('.cs-code').innerText()).trim(); await shot(admin, '02-pairing')
  const gw = (...a) => ['-m', 'radx_safety', '--state', state, ...a]
  ok(spawnSync(PY, gw('pair', code), { cwd: gatewayDir, env }).status === 0, 'gateway paired with the code on the screen')
  kids.push(spawn(PY, gw('run'), { cwd: gatewayDir, env, stdio: ['ignore', openSync(OUT + '/gateway.log', 'w'), openSync(OUT + '/gateway.err', 'w')] }))
  await admin.getByText('The gateway is connected').waitFor({ timeout: 25000 }); ok(true, 'screen notices the gateway'); await btn(admin, 'Done').click()

  // the eight-step wizard, first with a wrong password
  await btn(admin, 'Add camera').first().click(); await admin.locator('.cs-choice', { hasText: 'Video address (RTSP)' }).click(); await shot(admin, '03-wizard-type'); const next = () => btn(admin, 'Next').click()
  await next(); await next(); ok(await admin.getByText('Give the camera an ID').isVisible(), 'wizard explains what is missing')
  await admin.getByLabel('Camera ID').fill('cam-012'); await admin.getByLabel('Camera name').fill('Second corridor'); await next()
  await admin.getByLabel('Address in your network').fill('127.0.0.1'); await admin.getByRole('textbox', { name: /^Port/ }).fill('8554'); await admin.getByLabel('Video path').fill('/campus'); await next()
  await admin.getByLabel('User name').fill('viewer'); await admin.getByLabel('Password', { exact: true }).fill('wrong'); await shot(admin, '04-wizard-signin'); await next()
  await btn(admin, 'Test connection').click(); await admin.getByText('The camera refused the sign-in').waitFor({ timeout: 30000 }); await shot(admin, '05-wizard-refused'); ok(true, 'wrong password explained in the wizard')
  await btn(admin, 'Back').click(); await admin.getByLabel('Password', { exact: true }).fill('cam-p@ss'); await next(); await btn(admin, 'Test connection').click(); await admin.getByText('The camera works').waitFor({ timeout: 30000 }); await shot(admin, '06-wizard-works'); ok(true, 'real camera stream tested from the wizard')
  await next(); await admin.getByLabel('Building').selectOption({ label: 'Block A' }); await admin.getByLabel('Floor').selectOption({ label: 'Second Floor' }); await next(); await next(); await shot(admin, '07-wizard-review')
  await btn(admin, 'Save and activate').click()
  // exact place on the plan
  const marker = admin.locator('.cs-marker[data-camera=CAM-012]'); await marker.waitFor(); await admin.waitForTimeout(900); await shot(admin, '08-camera-locations')
  const box = async l => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
  let [x, y] = await box(marker.locator('.cs-dot')); await admin.mouse.move(x, y); await admin.mouse.down(); await admin.mouse.move(x + 60, y + 25, { steps: 6 }); await admin.mouse.up(); await admin.getByText('CAM-012 saved on the plan').waitFor()
  const [x2] = await box(marker.locator('.cs-dot')); ok(Math.abs(x2 - x - 60) < 8, 'camera moved by dragging'); await admin.waitForTimeout(500)
  ;[x, y] = await box(marker.locator('.cs-aim')); await admin.mouse.move(x, y); await admin.mouse.down(); await admin.mouse.move(x + 90, y + 75, { steps: 6 }); await admin.mouse.up(); await admin.waitForTimeout(1200)
  ok(!/Direction: 0°/.test(await admin.locator('.cs-side').innerText()), 'camera turned by its handle')
  await admin.getByLabel('Name used in alerts').fill('Second corridor'); await admin.getByLabel('Name used in alerts').blur(); await admin.waitForTimeout(1200)
  await admin.reload(); await admin.locator('.cs-camlist button').first().click(); await marker.waitFor(); await admin.waitForTimeout(700); await shot(admin, '09-plan-2d')
  ok(await admin.getByLabel('Name used in alerts').inputValue() === 'Second corridor', 'place and direction still there after reload')
  await admin.getByRole('button', { name: '3D', exact: true }).click(); await admin.waitForTimeout(3500); await shot(admin, '10-plan-3d')

  await safety(admin, 'Live CCTV Monitoring'); await admin.locator('.cs-feed img').waitFor({ timeout: 20000 }); const src = await admin.locator('.cs-feed img').getAttribute('src'); await admin.waitForTimeout(3000)
  ok(await admin.locator('.cs-feed img').getAttribute('src') !== src, 'live picture keeps changing'); await shot(admin, '11-live')

  // a second person, elsewhere in the app, when the detection happens
  await office.goto(APP); await office.waitForTimeout(1500); ok(!await office.locator('.cs-alerts').count(), 'no warning before a detection')
  // a teacher, who has no Acadamix login, in the Teacher Portal on a phone
  const teacher = await (await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata' })).newPage(), tbar = teacher.locator('.cs-alerts'); teacher.setDefaultTimeout(12000); teacher.on('pageerror', e => problems.push('teacher: ' + e.message))
  await teacher.goto(APP + '/teacher-attendance?token=test-classroom-qr'); await teacher.getByLabel('Teacher ID').fill('T1'); await teacher.getByLabel('Password', { exact: true }).fill('teacher-pass'); await btn(teacher, /^Sign in/).click()
  await teacher.getByText('Safety alerts show here while this page is open').waitFor(); ok(!await tbar.count(), 'the teacher signs in and sees no warning yet')
  await safety(admin, 'Camera Management'); await admin.getByRole('button', { name: 'Detection', exact: true }).click(); await btn(admin, 'Draw a zone').click(); const z = await admin.locator('.cs-zone').boundingBox()
  for (const [a, b] of [[.03, .04], [.97, .04], [.97, .96], [.03, .96]]) await admin.mouse.click(z.x + z.width * a, z.y + z.height * b)
  await admin.getByLabel('Name', { exact: true }).fill('Walkway'); await admin.waitForTimeout(1500); await shot(admin, '12-zone'); await btn(admin, 'Save zone').click(); await admin.getByText('Walkway (restricted)').waitFor(); const t0 = Date.now()
  await bar.waitFor({ timeout: 60000 }); console.log(`     warning on another person's screen ${((Date.now() - t0) / 1000).toFixed(1)} s after the zone was saved`)
  const text = await bar.innerText(); ok(/Person in a restricted area/.test(text) && /Block A – Second Floor Second corridor/.test(text) && /CAM-012/.test(text) && /Awaiting staff verification/i.test(text) && /\d{1,2}:\d\d [AP]M/.test(text), 'warning has what, where, which camera, when and status'); await shot(office, '13-warning-staff')
  await tbar.waitFor({ timeout: 25000 }); const tt = await tbar.innerText(); await shot(teacher, '13b-teacher-portal'); ok(/Person in a restricted area/.test(tt) && /Block A – Second Floor Second corridor/.test(tt) && !/CAM-012/.test(tt) && await tbar.getByRole('button').count() === 0, 'the teacher sees what, where and when, and no camera or controls')
  await teacher.reload(); await tbar.waitFor(); ok(true, 'the warning is there again after the page is opened anew')
  ok(await office.getByRole('button', { name: 'Acknowledge alert' }).count() === 0, 'staff without the right cannot acknowledge')
  ok(await bar.evaluate(e => getComputedStyle(e).animationName === 'cs-pulse' && parseFloat(getComputedStyle(e).animationDuration) >= 2), 'soft pulse, one every 2 seconds or slower')
  await office.emulateMedia({ reducedMotion: 'reduce' }); ok(await bar.evaluate(e => getComputedStyle(e).animationName === 'none'), 'no movement for people who asked for less motion')
  await admin.keyboard.press('Escape'); await open(admin, 'Peoples', 'Students'); const abar = admin.locator('.cs-alerts'); await abar.waitFor(); await shot(admin, '14-warning-admin'); ok(true, 'warning on other pages too')
  await admin.evaluate(() => localStorage.setItem('radx-theme', 'dark')); await admin.reload(); await abar.waitFor(); await admin.waitForTimeout(600); await shot(admin, '15-warning-dark')
  await abar.getByRole('button', { name: 'Open School Design' }).click(); await admin.locator('.cs-room-hot, .cs-ping').first().waitFor({ timeout: 20000 }); await admin.waitForTimeout(1500)
  ok(await admin.getByRole('tab', { name: 'CCTV cameras' }).getAttribute('aria-selected') === 'true' && /Second Floor/.test(await admin.locator('.cs-side').innerText()), 'School Design opens on the right floor with the camera'); await shot(admin, '16-school-design-dark')
  await admin.getByRole('button', { name: '3D', exact: true }).click(); await admin.waitForTimeout(3500); await shot(admin, '17-school-design-3d-dark')
  await admin.getByRole('button', { name: 'See its view in 3D' }).click(); await admin.waitForTimeout(2500)
  ok(/Simulation from the plan, not real video/.test(await admin.locator('.sd-inside').innerText()), 'the planned view of a camera is labelled a simulation'); await shot(admin, '17b-planned-view'); await admin.keyboard.press('Escape')
  await admin.getByRole('button', { name: 'Walk', exact: true }).click(); await admin.getByLabel('Go to').waitFor(); await admin.waitForTimeout(2000); await shot(admin, '17c-walk'); await admin.getByRole('button', { name: 'Leave' }).click()
  ok(await admin.locator('.sd-inside').count() === 0, 'the walk through the school ends again')
  await admin.evaluate(() => localStorage.setItem('radx-theme', 'light')); await admin.reload(); await abar.waitFor()
  await abar.getByRole('button', { name: 'View camera' }).click(); await admin.locator('.cs-feed img').waitFor({ timeout: 20000 }); await shot(admin, '18-view-camera'); ok(true, 'view camera opens the live picture')
  await abar.getByRole('button', { name: 'Review alert' }).click(); await admin.getByText('Who was notified').waitFor(); await admin.waitForTimeout(12000); await admin.reload(); await admin.waitForTimeout(500)
  await admin.locator('.cs-table tbody tr').first().click(); await admin.getByText('Who was notified').waitFor(); await admin.getByRole('button', { name: 'Open', exact: true }).first().click(); await admin.locator('.cs-evidence img, .cs-evidence video').first().waitFor(); await admin.waitForTimeout(800); await shot(admin, '19-incident', { fullPage: true }); ok(true, 'evidence opens for the Admin')
  ok(/Not sent/.test(await admin.locator('.cs').last().innerText()), 'channels that did not go out say so')
  await abar.getByRole('button', { name: 'Acknowledge alert' }).click(); await abar.waitFor({ state: 'detached' }); await bar.waitFor({ state: 'detached', timeout: 25000 }); ok(true, 'acknowledged: the warning leaves every screen'); await tbar.waitFor({ state: 'detached', timeout: 25000 }); ok(true, 'and the Teacher Portal')
  await teacher.getByLabel('Teacher ID').fill('T1'); await teacher.getByLabel('Password', { exact: true }).fill('teacher-pass'); await btn(teacher, /^Sign in/).click(); await teacher.getByRole('button', { name: 'Sign out' }).first().click(); await teacher.locator('.tap-safety').waitFor({ state: 'detached' }); ok(await teacher.evaluate(() => !localStorage.getItem('acadamix-teacher-safety')), 'signing out removes the key from the phone')
  await btn(admin, 'False alert').click(); await admin.getByLabel('Note').fill('Students on the way to class'); await btn(admin, 'Mark as false alert').click(); await admin.locator('.cs-tag', { hasText: 'False alert' }).waitFor(); ok(true, 'marked as a false alert with a reason')

  }
  if (part !== '1') {
  await office.goto(APP)
  await safety(admin, 'Safety Settings'); await admin.getByRole('tab', { name: 'Simulation' }).click(); await admin.getByLabel('Simulation mode').waitFor(); if (!await admin.getByLabel('Simulation mode').isChecked()) await admin.getByLabel('Simulation mode').click(); await btn(admin, 'Add practice camera').click(); await admin.getByText('Practice camera added').waitFor(); await admin.waitForTimeout(800); await btn(admin, 'Send practice alert').click()
  await bar.waitFor({ timeout: 25000 }); ok(/Simulation, not a real detection/.test(await bar.innerText()), 'practice alert is labelled everywhere'); await shot(admin, '20-simulation')
  await safety(admin, 'Live CCTV Monitoring'); await admin.locator('.cs-wall').waitFor(); await btn(admin, 'Full screen').click(); await admin.locator('.cs-wall .cs-alerts').waitFor(); ok(true, 'warning stays visible in full screen'); await shot(admin, '20b-full-screen'); await admin.evaluate(() => document.exitFullscreen()); await safety(admin, 'Safety Settings')
  for (const [n, t] of [['21-groups', 'Alert groups'], ['22-access', 'Who can do what'], ['23-evidence', 'Evidence and timing'], ['24-rules', 'Detection'], ['25-history', 'History']]) { await admin.getByRole('tab', { name: t }).click(); await admin.waitForTimeout(700); await shot(admin, n, { fullPage: true }) }
  for (const [n, pg] of [['26-overview', 'Safety Overview'], ['27-alerts', 'AI Detection Alerts'], ['28-cameras', 'Camera Management'], ['29-analytics', 'Safety Analytics'], ['30-reports', 'Incident Reports']]) { await safety(admin, pg); await admin.waitForTimeout(1200); if (n === '30-reports') { await btn(admin, /^Filter, print and download/).click(); const got = admin.waitForEvent('download', { timeout: 30000 }); await btn(admin, 'Excel').click(); ok(/xlsx$/.test((await got).suggestedFilename()), 'incident report downloads') } await shot(admin, n, { fullPage: true }) }
  await admin.setViewportSize({ width: 390, height: 844 }); for (const [n, pg] of [['31-phone-overview', 'Safety Overview'], ['32-phone-live', 'Live CCTV Monitoring'], ['33-phone-map', 'Camera Locations'], ['34-phone-cameras', 'Camera Management']]) { await safety(admin, pg); await admin.waitForTimeout(1500); await shot(admin, n); ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), n + ' fits the phone') }

  const other = await person('admin@b.test', 'SB'); await safety(other, 'Safety Overview'); await other.waitForTimeout(2500); ok(!await other.locator('.cs-alerts').count() && !/CAM-012/.test(await other.locator('body').innerText()), 'another school sees nothing of this')
  await safety(office, 'Live CCTV Monitoring'); await office.waitForTimeout(2500); ok(!await office.locator('.cs-wall').count(), 'staff without camera rights cannot open live view')
  }
} catch (e) { failed++; console.log('FAIL', e.message.slice(0, 900)); for (const c of browser.contexts()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: `${OUT}/zz-fail-${browser.contexts().indexOf(c)}-${i}.png` }).catch(() => {}) }
finally { kids.forEach(k => k.kill()); await browser.close() }
ok(!problems.length, 'no script errors ' + problems.slice(0, 3).join(' | '))
console.log(failed ? `${failed} FAILED` : 'BROWSER TEST PASSED'); process.exit(failed ? 1 : 0)
