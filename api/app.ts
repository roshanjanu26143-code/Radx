// The page of the Parent Portal and the Bus Portal, on Vercel. vercel.json sends /parent/, /parent-transport and /bus-device here.
// RADX decides in the Control Center (Software Updates) which version of each app is live; this only reads that decision and answers
// with the page of that build. The programs of a build never change and come from /assets/apps/<app>/<build>/.
// A school must never see an error because of this: without an answer the last known page is used, and before any version is
// published, or when nothing is known, the page that was deployed together with Acadamix ("original").
declare const process: { env: Record<string, string | undefined> }

const API = process.env.VITE_SUPABASE_URL ?? 'https://rofbsjdsxqwbccnoyvyp.supabase.co'
const KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_KgShQ5e1PN7kV6XeftBVCg_RI8zTV3c' // public by design
const FILES: Record<string, string> = { parent_portal: '/parent.html', bus_portal: '/bus-device.html' }
const PLACE = '<meta name="radx-version" content="original"'

type Live = { version: string; html: string }
const known = new Map<string, Live>()

/** null: no version is published, so the original page is right. Throws when that is not known. */
async function live(product: string): Promise<Live | null> {
  const r = await fetch(`${API}/rest/v1/rpc/software_live?p_code=${product}`, { headers: { apikey: KEY }, signal: AbortSignal.timeout(4000) })
  if (!r.ok) throw new Error(`software_live ${r.status}`)
  const v = await r.json() as { managed: boolean; version: string; build: string; html: string } | null
  if (!v?.managed) return null
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v.version) || !v.html.includes(PLACE) || !v.html.includes(`/assets/apps/${product}/${v.build}/`)) throw new Error('software_live: unusable page')
  return { version: v.version, html: v.html.replace(PLACE, PLACE.replace('original', v.version)) }
}

const page = (html: string, version: string, guess: boolean) => new Response(html, { headers: {
  'Content-Type': 'text/html; charset=utf-8', 'X-Radx-Version': version, ...(guess ? { 'X-Radx-Fallback': '1' } : {}),
  // phones always ask; Vercel answers for 15 seconds without asking the database again, so a switch is live after that time
  'Cache-Control': 'public, max-age=0, must-revalidate', 'Vercel-CDN-Cache-Control': `max-age=${guess ? 5 : 15}`,
} })

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url), at = /^\/(parent|bus-device)/.exec(url.pathname)?.[1] // the address the visitor opened, when Vercel passes it on
  const product = at ? (at === 'parent' ? 'parent_portal' : 'bus_portal') : url.searchParams.get('app') ?? ''
  if (!FILES[product]) return new Response('Not found', { status: 404 })
  let guess = false
  try {
    const v = await live(product)
    if (v) { known.set(product, v); return page(v.html, v.version, false) }
    known.delete(product)
  } catch (e) {
    console.error(e instanceof Error ? e.message : e); guess = true
    const last = known.get(product)
    if (last) return page(last.html, last.version, true)
  }
  const host = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : url.origin
  const own = await fetch(host + FILES[product], { signal: AbortSignal.timeout(6000) }).catch(() => null), html = own?.ok ? await own.text() : ''
  return html.includes(PLACE) ? page(html, 'original', guess) : new Response(null, { status: 307, headers: { Location: FILES[product], 'Cache-Control': 'no-store' } })
}
