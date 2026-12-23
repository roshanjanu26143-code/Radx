import { notFound } from 'next/navigation'
import { NotesPage } from '@/components/NotesPage'
import { findProduct, getSite, pageMeta } from '@/lib/content'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ product: string; version: string }> }
/** Public versions only: a draft, testing or withdrawn version answers "not found", like one that never existed. */
const find = async (params: Props['params']) => { const { product, version } = await params; const p = findProduct(await getSite(), product); return { p, r: p?.releases.find((x) => x.version === version) ?? null } }
export async function generateMetadata({ params }: Props) { const { p, r } = await find(params); return p && r ? pageMeta('', `/${p.slug}/release-notes/${r.version}`, `${r.version} release notes | ${p.name}`, { fallbackDescription: r.summary || undefined }) : {} }
export default async function VersionNotes({ params }: Props) { const { p, r } = await find(params); if (!p || !r) notFound(); return <NotesPage product={p} release={r} /> }
