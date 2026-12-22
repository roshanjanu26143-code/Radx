import type { MetadataRoute } from 'next'
import { getSite, siteUrl } from '@/lib/content'

export const revalidate = 60
export default async function robots(): Promise<MetadataRoute.Robots> {
  const s = await getSite()
  return s.settings.indexing_enabled ? { rules: { userAgent: '*', allow: '/', disallow: '/get/' }, sitemap: `${siteUrl(s)}/sitemap.xml` } : { rules: { userAgent: '*', disallow: '/' } }
}
