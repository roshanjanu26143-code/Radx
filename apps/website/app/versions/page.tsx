import Link from 'next/link'
import { DownloadButton, Signed } from '@/components/Release'
import { ChannelTag, PageHead } from '@/components/ui'
import { acadamix, getSite, pageMeta } from '@/lib/content'
import { day, fileSize } from '@/lib/format'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
export const generateMetadata = () => pageMeta('versions', '/versions', 'Version history | RADX Acadamix', { title: 'Version history | RADX Acadamix', description: 'Every public version of RADX Acadamix for Windows, with its date, size, checksum and release notes.' })
export default async function Versions() {
  const s = await getSite(); const p = acadamix(s); const list = p?.releases ?? []
  return <><PageHead title="Version history" lead="Every public version of RADX Acadamix for Windows, newest first." /><div className="wrap section">
    {!list.length ? <div className="empty"><h2>No public versions yet</h2><p>Versions appear here when RADX publishes them.</p></div> : <ul className="versions">{list.map((r) => <li key={r.id} id={r.version}>
      <div className="v-name"><h2>{r.version}</h2><ChannelTag code={r.channel} />{r.id === p?.latest?.id && <span className="tag tag-available">Latest</span>}{r.status === 'deprecated' && <span className="tag">Replaced</span>}</div>
      <div><p className="fine">{day(r.published_at)}, {fileSize(r.file_size)}. {r.min_windows}. <Signed r={r} /></p>{r.summary && <p>{r.summary}</p>}{r.status_note && <p className="alert">{r.status_note}</p>}<p className="sum"><span>SHA-256</span> <code>{r.sha256}</code></p></div>
      <div className="v-actions"><DownloadButton id={r.id} quiet>Download<span className="sr"> version {r.version}</span></DownloadButton><Link href={`/release-notes/${r.version}`}>Release notes<span className="sr"> of {r.version}</span></Link></div></li>)}</ul>}
  </div></>
}
