import 'server-only'
import http from 'node:http'
import https from 'node:https'
import { cache } from 'react'
import type { Metadata } from 'next'

/** Everything on this website comes from RADX Control Center through this address. Nothing here holds a version, price or download link. */
export const API = process.env.RADX_SITE_API ?? 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/radx-site'

export type NoteItem = { category: string; body: string }
export type Release = { id: string; version: string; channel: string; status: 'published' | 'deprecated'; summary: string; min_windows: string; tested_windows: string; file_name: string; file_size: number; sha256: string; signed: boolean; publisher: string | null; mandatory_reason: string | null; status_note: string; published_at: string; notes: NoteItem[] }
export type Feature = { key: string; title: string; description: string; status: 'available' | 'beta' | 'coming_soon'; points?: string[]; image?: string | null; image_dark?: string | null }
export type Product = { slug: string; name: string; tagline: string; summary: string; features: Feature[]; latest: Release | null; releases: Release[]; install?: { url: string; platforms: string[] } | null }
/** What the download buttons give: the newest Stable version or, until there is one, the newest Beta. */
export const offerOf = (p: Product) => p.latest ?? p.releases.find((r) => r.channel === 'beta' && r.status === 'published') ?? null
export type Plan = { product?: string; code: string; name: string; description: string; highlights: string[] | null; recommended: boolean; trial_days: number | null; currency: string; prices: { interval: string; months: number; net_paise: number }[]; features?: Record<string, boolean>; limits?: Record<string, number | null> }
export type PriceList = { plans: Plan[]; gst_enabled: boolean; trial: { enabled: boolean; plan: Plan } | null; addons: { product?: string; code: string; name: string; description: string; monthly_price_paise: number; eligible_plan_codes: string[] }[]; limits: { key: string; name: string; unit: string; planned: boolean }[]; modules: { key: string; name: string; features: { key: string; name: string; description: string; planned: boolean }[] }[] }
type Page = { title: string; description: string; content: Record<string, any>; updated_at: string }
export type Site = {
  settings: { site_url: string | null; company_name: string; tagline: string; support_email: string | null; support_phone: string | null; address: string | null; notice: string; contact_enabled: boolean; indexing_enabled: boolean }
  pages: Record<string, Page | undefined>; plans: PriceList | null; channels: { code: string; name: string; description: string }[]; products: Product[]
}
const EMPTY: Site = { settings: { site_url: null, company_name: 'RADX', tagline: 'Intelligent Technology. Simplified Management.', support_email: null, support_phone: null, address: null, notice: '', contact_enabled: false, indexing_enabled: false }, pages: {}, plans: null, channels: [], products: [] }

/**
 * Reads without the Next.js fetch cache. Pages are already kept for a minute (`revalidate` in the layout); a second cache
 * underneath would rebuild a page from the previous answer, and a withdrawn version would stay visible for longer.
 */
const read = (url: string) => new Promise<string>((resolve, reject) => {
  const req = (url.startsWith('https:') ? https : http).get(url, { timeout: 8000 }, (res) => {
    let body = ''; res.setEncoding('utf8'); res.on('data', (d) => { body += d }); res.on('error', reject)
    res.on('end', () => (res.statusCode === 200 ? resolve(body) : reject(new Error(`Content server answered ${res.statusCode}`))))
  })
  req.on('timeout', () => req.destroy(new Error('Content server did not answer in time'))); req.on('error', reject)
})

let lastGood: Site | null = null
/** Published content. If the server does not answer, visitors see the last good answer this server had. */
export const getSite = cache(async (): Promise<Site> => {
  try {
    return (lastGood = JSON.parse(await read(`${API}/content`)) as Site)
  } catch (e) {
    // A build must not fail because the content server is not reachable yet; the page fills itself on the next refresh.
    if (process.env.NEXT_PHASE === 'phase-production-build') { console.warn('RADX content is not available during this build:', e instanceof Error ? e.message : e); return EMPTY }
    if (lastGood) return lastGood
    throw e
  }
})
/** RADX can have any number of products. Each has its own page and downloads under /<slug>. */
export const findProduct = (s: Site, slug: string) => s.products.find((p) => p.slug === slug) ?? null
/** The RADX price list belongs to Acadamix until the server names another product on a plan. */
export function pricesOf(s: Site, slug: string): PriceList | null {
  const l = s.plans; const of = (x: { product?: string }) => (x.product ?? 'acadamix') === slug; const plans = l?.plans.filter(of) ?? []; if (!l || !plans.some((x) => x.prices.length)) return null
  return { ...l, plans, trial: l.trial && of(l.trial.plan) ? l.trial : null, addons: l.addons?.filter(of) ?? [], limits: l.limits ?? [], modules: l.modules ?? [] }
}
/** The picture that stands for a product: the first one among its features. */
export const pictureOf = (p: Product) => p.features.find((f) => f.image)?.image ?? null

export const siteUrl = (s: Site) => s.settings.site_url ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:5175')
export async function pageMeta(key: string, path: string, fallback: string, extra?: { fallbackDescription?: string }): Promise<Metadata> {
  const s = await getSite(); const p = s.pages[key]; const title = p?.title ?? fallback; const description = p?.description || extra?.fallbackDescription
  return { title, description, alternates: { canonical: path }, openGraph: { title, description, url: path, siteName: s.settings.company_name, type: 'website', locale: 'en_IN' }, twitter: { card: 'summary_large_image', title, description } }
}
