import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ProductNav } from '@/components/Products'
import { DownloadButton, Signed } from '@/components/Release'
import { ChannelTag, PageHead } from '@/components/ui'
import { findProduct, getSite, pageMeta } from '@/lib/content'
import { day, fileSize } from '@/lib/format'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ product: string }> }
export async function generateMetadata({ params }: Props) { const p = findProduct(await getSite(), (await params).product); return p ? pageMeta('', `/${p.slug}/versions`, `Version history | ${p.name}`, { fallbackDescription: `Every public version of ${p.name} for Windows, with its date, size, checksum and release notes.` }) : {} }
export default async function Versions({ params }: Props) {
  const p = findProduct(await getSite(), (await params).product); if (!p) notFound(); const list = p.releases
  return <><PageHead title="Version history" lead={`Every public version of ${p.name} for Windows, newest first.`} /><ProductNav product={p} at="versions" /><div className="wrap section">
    {!list.length ? <div className="empty"><h2>No public versions yet</h2><p>Versions appear here when RADX publishes them.</p></div> : <ul className="versions">{list.map((r) => <li key={r.id} id={r.version}>
      <div className="v-name"><h2>{r.version}</h2><ChannelTag code={r.channel} />{r.id === p.latest?.id && <span className="tag tag-available">Latest</span>}{r.status === 'deprecated' && <span className="tag">Replaced</span>}</div>
      <div><p className="fine">{day(r.published_at)}, {fileSize(r.file_size)}. {r.min_windows}. <Signed r={r} /></p>{r.summary && <p>{r.summary}</p>}{r.status_note && <p className="alert">{r.status_note}</p>}<p className="sum"><span>SHA-256</span> <code>{r.sha256}</code></p></div>
      <div className="v-actions"><DownloadButton product={p.slug} id={r.id} quiet>Download<span className="sr"> version {r.version}</span></DownloadButton><Link href={`/${p.slug}/release-notes/${r.version}`}>Release notes<span className="sr"> of {r.version}</span></Link></div></li>)}</ul>}
  </div></>
}
