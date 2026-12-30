import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ProductNav } from '@/components/Products'
import { devices, DownloadButton, InstallCard, ReleaseCard, Signed } from '@/components/Release'
import { ChannelTag, PageHead, Preparing } from '@/components/ui'
import { findProduct, getSite, offerOf, pageMeta, type Release } from '@/lib/content'
import { day, fileSize } from '@/lib/format'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ product: string }> }
export async function generateMetadata({ params }: Props) { const p = findProduct(await getSite(), (await params).product); return p ? pageMeta('', `/${p.slug}/download`, `Download ${p.name}`, { fallbackDescription: `Install the official ${p.name} application${p.install ? ` on ${devices(p)}` : ''}.` }) : {} }
export default async function Download({ params }: Props) {
  const s = await getSite(); const p = findProduct(s, (await params).product); if (!p) notFound()
  const c = s.pages.download?.content; if (!c) return <Preparing />
  const offer = offerOf(p)
  const tests = s.channels.filter((x) => x.code !== 'stable').map((x) => ({ ...x, r: p.releases.find((r) => r.channel === x.code && r.status === 'published') })).filter((x): x is typeof x & { r: Release } => !!x.r && x.r.id !== offer?.id)
  const sample = offer ?? tests[0]?.r
  return <><PageHead title={`Download ${p.name}`} lead={`The official ${p.name} application${p.install ? ', on every device you use' : ''}.`} /><ProductNav product={p} at="download" /><div className="wrap section stack">
    {p.install && <InstallCard product={p} />}
    {offer ? <>{p.install && <h2>Windows installer</h2>}<ReleaseCard r={offer} product={p} /></> : p.install ? null : <div className="empty"><h2>{c.no_stable.title}</h2><p>{c.no_stable.body}</p><Link className="btn btn-quiet" href="/support#contact">Ask us about it</Link></div>}
    {tests.map((t) => <section key={t.code} className="test-build"><div><h2>{t.name} {t.r.version} <ChannelTag code={t.code} name={t.name} /></h2><p>{t.description}</p><p className="fine">{day(t.r.published_at)}, {fileSize(t.r.file_size)}. <Signed r={t.r} /></p></div><DownloadButton product={p.slug} id={t.r.id} quiet>Download the {t.name} version</DownloadButton></section>)}
    {sample && <section className="split verify"><div><h2>{c.verify.title}</h2><p>{c.verify.body}</p></div><div><pre tabIndex={0}><code>Get-FileHash .\{sample.file_name} -Algorithm SHA256</code></pre><dl className="sums"><div><dt>SHA-256 of {sample.version}</dt><dd><code>{sample.sha256}</code></dd></div></dl></div></section>}
    <p className="fine"><Link href="/support#installation">Installation guide</Link> and <Link href="/support#requirements">system requirements</Link>.</p>
  </div></>
}
