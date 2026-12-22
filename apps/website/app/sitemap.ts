import type { MetadataRoute } from 'next'
import { acadamix, getSite, siteUrl } from '@/lib/content'

export const revalidate = 60
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const s = await getSite(); const base = siteUrl(s); const page = (path: string, key?: string) => ({ url: `${base}${path}`, lastModified: key ? s.pages[key]?.updated_at : undefined })
  return [page('/', 'home'), page('/acadamix', 'acadamix'), page('/download', 'download'), page('/versions'), page('/release-notes'), page('/support', 'support'), page('/about', 'about'), page('/privacy', 'privacy'), ...(acadamix(s)?.releases ?? []).map((r) => ({ url: `${base}/release-notes/${r.version}`, lastModified: r.published_at }))]
}
