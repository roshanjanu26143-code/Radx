import Link from 'next/link'
import { Suspense } from 'react'
import { Problem } from '@/components/Problem'
import { stateOf } from '@/components/Products'
import { ReleaseCard } from '@/components/Release'
import { Arrow, PageHead, Preparing } from '@/components/ui'
import { getSite, pageMeta } from '@/lib/content'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
export const generateMetadata = () => pageMeta('download', '/download', 'Download centre | RADX')
/** The newest Stable version of every product. */
export default async function Downloads() {
  const s = await getSite(); const c = s.pages.download?.content; if (!c || !s.products.length) return <Preparing />
  return <><PageHead title={c.title} lead={c.description} /><div className="wrap section stack"><Suspense><Problem /></Suspense>
    {s.products.map((p) => (p.latest ? <div key={p.slug}><ReleaseCard r={p.latest} product={p} /></div> : <div key={p.slug} className="empty"><p className="tag">{stateOf(p)}</p><h2>{p.name}</h2><p>{c.no_stable.body}</p><p><Link className="more" href={`/${p.slug}/download`}>{p.name} downloads<Arrow /></Link></p></div>))}
    <p className="fine">For Windows computers only. <Link href="/support#installation">Installation guide</Link> and <Link href="/support#requirements">system requirements</Link>.</p>
  </div></>
}
