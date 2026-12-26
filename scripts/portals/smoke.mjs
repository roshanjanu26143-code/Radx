// Opens a finished build in a real browser, at the addresses it will have, and fails when it does not start.
// Usage: PRODUCT=parent_portal BUILD=<build> node scripts/portals/smoke.mjs   (CHROMIUM=<path> uses a browser that is already there)
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const { PRODUCT, BUILD, CHROMIUM } = process.env, parent = PRODUCT === 'parent_portal', dir = `dist-portals/${PRODUCT}`, base = `/assets/apps/${PRODUCT}/${BUILD}/`
const address = parent ? '/parent/' : '/bus-device', TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', woff2: 'font/woff2', png: 'image/png', webmanifest: 'application/manifest+json' }
const missing = [], problems = []
const server = createServer(async (req, res) => {
  const path = req.url.split(/[?#]/)[0], file = path === address ? `${dir}/${parent ? 'parent' : 'bus-device'}.html` : path.startsWith(base) ? `${dir}/${path.slice(base.length)}` : `public${path}`
  try { const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] ?? 'application/octet-stream' }); res.end(b) } catch { if (path !== '/favicon.ico') missing.push(path); res.writeHead(404); res.end() }
}).listen(4173)
const browser = await chromium.launch(CHROMIUM ? { executablePath: CHROMIUM } : { channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.on('pageerror', e => problems.push(e.message))
  // a build is tried without the live service; the start screen does not need it
  await page.route(/supabase\.co/, r => r.abort())
  await page.goto('http://localhost:4173' + address)
  await page.waitForFunction(() => (document.getElementById('root')?.innerText ?? '').trim().length > 20, null, { timeout: 20_000 })
  await page.waitForTimeout(1500)
  console.log(`${PRODUCT} starts with: ${(await page.innerText('#root')).replace(/\s+/g, ' ').slice(0, 120)}`)
} catch (e) { problems.push(e.message) } finally { await browser.close(); server.close() }
if (missing.length || problems.length) { console.error('This build does not start properly.', { missing, problems }); process.exit(1) }
