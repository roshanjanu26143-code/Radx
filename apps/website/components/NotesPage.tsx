import Link from 'next/link'
import type { Product, Release } from '@/lib/content'
import { day } from '@/lib/format'
import { ProductNav } from './Products'
import { Notes } from './Release'
import { ChannelTag, PageHead } from './ui'

export function NotesPage({ product, release }: { product: Product; release: Release | null }) {
  return <><PageHead title="Release notes" lead={`What changed in each version of ${product.name} for Windows.`} /><ProductNav product={product} at="release-notes" /><div className="wrap section">
    {!release ? <div className="empty"><h2>No release notes yet</h2><p>Notes appear here with the first public version.</p></div> : <div className="notes-page">
      <nav aria-label="Versions">{product.releases.map((r) => <Link key={r.id} href={`/${product.slug}/release-notes/${r.version}`} aria-current={r.id === release.id ? 'page' : undefined}>{r.version}<small>{r.channel === 'stable' ? day(r.published_at) : `${r.channel}, ${day(r.published_at)}`}</small></Link>)}</nav>
      <article><header><h2>{release.version}</h2><ChannelTag code={release.channel} /><p className="fine">{day(release.published_at)}</p></header>{release.summary && <p className="lead">{release.summary}</p>}{release.mandatory_reason && <p className="alert">This is a required {release.mandatory_reason} update.</p>}{release.status_note && <p className="alert">{release.status_note}</p>}<Notes notes={release.notes} /><p><Link className="btn btn-quiet" href={release.id === product.latest?.id ? `/${product.slug}/download` : `/${product.slug}/versions#${release.version}`}>Go to the download</Link></p></article></div>}
  </div></>
}
