import Link from 'next/link'
import type { NoteItem, Product, Release } from '@/lib/content'
import { CATEGORIES, day, fileSize } from '@/lib/format'
import { ChannelTag, Windows } from './ui'

export function Notes({ notes }: { notes: NoteItem[] }) {
  return <div className="notes">{CATEGORIES.filter(([c]) => notes.some((n) => n.category === c)).map(([c, label]) => <section key={c} className={`note-${c}`}><h3>{label}</h3><ul>{notes.filter((n) => n.category === c).map((n, i) => <li key={i}>{n.body}</li>)}</ul></section>)}</div>
}
/** A plain link, never prefetched: each visit counts as a download. */
export const DownloadButton = ({ product, id, children, quiet }: { product: string; id: string; children: React.ReactNode; quiet?: boolean }) => <a className={quiet ? 'btn btn-quiet' : 'btn'} href={`/get/${product}/${id}`} rel="nofollow">{!quiet && <Windows />}{children}</a>
export const Signed = ({ r }: { r: Release }) => (r.signed ? <>Signed by {/CN=([^,]+)/.exec(r.publisher ?? '')?.[1] ?? r.publisher}</> : <>Unsigned test build. Windows will show a warning.</>)

export function ReleaseCard({ r, product }: { r: Release; product: Product }) {
  return <article className="release-card"><header><h2>{product.name} <span>{r.version}</span></h2><ChannelTag code={r.channel} /></header>{r.summary && <p>{r.summary}</p>}
    <dl><div><dt>Platform</dt><dd>Windows, 64-bit</dd></div><div><dt>File type</dt><dd>.exe installer</dd></div><div><dt>Released</dt><dd>{day(r.published_at)}</dd></div><div><dt>File size</dt><dd>{fileSize(r.file_size)}</dd></div><div><dt>Works on</dt><dd>{r.min_windows}</dd></div><div><dt>Publisher</dt><dd><Signed r={r} /></dd></div></dl>
    <div className="actions"><DownloadButton product={product.slug} id={r.id}>Download {r.channel === 'stable' ? '' : `${r.channel[0].toUpperCase()}${r.channel.slice(1)} `}for Windows</DownloadButton><Link className="btn btn-quiet" href={`/${product.slug}/release-notes/${r.version}`}>View release notes</Link><Link className="btn btn-quiet" href={`/${product.slug}/versions`}>Previous versions</Link></div>
  </article>
}
