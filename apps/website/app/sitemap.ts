import type { MetadataRoute } from 'next'
import { getSite, pricesOf, siteUrl } from '@/lib/content'

export const revalidate = 60
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const s = await getSite(); const base = siteUrl(s); const page = (path: string, key?: string) => ({ url: `${base}${path}`, lastModified: key ? s.pages[key]?.updated_at : undefined })
  return [page('/', 'home'), page('/products'), page('/download', 'download'), page('/support', 'support'), page('/about', 'about'), page('/privacy', 'privacy'), ...s.products.flatMap((p) => [page(`/${p.slug}`, p.slug), ...(pricesOf(s, p.slug) ? [page(`/${p.slug}/pricing`)] : []), page(`/${p.slug}/download`), page(`/${p.slug}/versions`), page(`/${p.slug}/release-notes`), ...p.releases.map((r) => ({ url: `${base}/${p.slug}/release-notes/${r.version}`, lastModified: r.published_at }))])]
}
