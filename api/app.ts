// The page of the Parent Portal and the Bus Portal, on Vercel. vercel.json sends /parent/, /parent-transport and /bus-device here.
// RADX decides in the Control Center (Software Updates) which versions of each app may run; this only reads that decision.
// A phone keeps the version it runs, named in a cookie, until its user chooses UPDATE NOW, a deadline passes or RADX takes the version
// back; a new visitor gets the live version. The programs of a build never change and come from /assets/apps/<app>/<build>/.
// A school must never see an error because of this: without an answer the last known page is used, and before any version is
// published, or when nothing is known, the page that was deployed together with Acadamix ("original").
declare const process: { env: Record<string, string | undefined> }

const API = process.env.VITE_SUPABASE_URL ?? 'https://rofbsjdsxqwbccnoyvyp.supabase.co'
const KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_KgShQ5e1PN7kV6XeftBVCg_RI8zTV3c' // public by design
const FILES: Record<string, string> = { parent_portal: '/parent.html', bus_portal: '/bus-device.html' }
const PLACE = '<meta name="radx-version" content="original"'

const VERSION = /^(original|\d{1,4}\.\d{1,4}\.\d{1,4})$/, FRESH = 10_000

type Page = { version: string; html: string } | null // null: the original page
const known = new Map<string, { at: number; page: Page }>()

/** The version this phone runs, or '' for a new visitor. The cookie is a wish: the database decides whether that version is still given out. */
function pinned(request: Request, product: string) {
  const v = new RegExp(`(?:^|;\\s*)radx_app_${product}=([^;]*)`).exec(request.headers.get('cookie') ?? '')?.[1] ?? ''
  return VERSION.test(v) ? v : ''
}
/** Throws when the answer is not known. */
async function ask(product: string, version: string): Promise<Page> {
  const r = await fetch(`${API}/rest/v1/rpc/software_page?p_code=${product}${version && `&p_version=${version}`}`, { headers: { apikey: KEY }, signal: AbortSignal.timeout(4000) })
  if (!r.ok) throw new Error(`software_page ${r.status}`)
  const v = await r.json() as { managed: boolean; version: string; build: string; html: string } | null
  if (!v?.managed) return null
  if (v.version === 'original' || !VERSION.test(v.version) || !v.html.includes(PLACE) || !v.html.includes(`/assets/apps/${product}/${v.build}/`)) throw new Error('software_page: unusable page')
  return { version: v.version, html: v.html.replace(PLACE, PLACE.replace('original', v.version)) }
}

const page = (product: string, html: string, version: string, guess: boolean) => new Response(html, { headers: {
  'Content-Type': 'text/html; charset=utf-8', 'X-Radx-Version': version,
  // phones run different versions, so no cache between them and this function may keep an answer
  'Cache-Control': 'private, no-cache', 'Vary': 'Cookie',
  // an answer given without the database must not change what the phone runs. The app reads and sets this cookie as well.
  ...(guess ? { 'X-Radx-Fallback': '1' } : { 'Set-Cookie': `radx_app_${product}=${version}; Path=/; Max-Age=34560000; SameSite=Lax; Secure` }),
} })

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url), at = /^\/(parent|bus-device)/.exec(url.pathname)?.[1] // the address the visitor opened, when Vercel passes it on
  const product = at ? (at === 'parent' ? 'parent_portal' : 'bus_portal') : url.searchParams.get('app') ?? ''
  if (!FILES[product]) return new Response('Not found', { status: 404 })
  const wish = pinned(request, product), key = `${product} ${wish}`
  let guess = false, found = known.get(key)
  if (!found || Date.now() - found.at > FRESH) {
    try { found = { at: Date.now(), page: await ask(product, wish) }; known.set(key, found) }
    catch (e) { console.error(e instanceof Error ? e.message : e); guess = true }
  }
  if (found?.page) return page(product, found.page.html, found.page.version, guess)
  const host = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : url.origin
  const own = await fetch(host + FILES[product], { signal: AbortSignal.timeout(6000) }).catch(() => null), html = own?.ok ? await own.text() : ''
  return html.includes(PLACE) ? page(product, html, 'original', guess) : new Response(null, { status: 307, headers: { Location: FILES[product], 'Cache-Control': 'no-store' } })
}
/** For uptime checks. */
export async function HEAD(request: Request): Promise<Response> {
  const r = await GET(request)
  return new Response(null, { status: r.status, headers: r.headers })
}
