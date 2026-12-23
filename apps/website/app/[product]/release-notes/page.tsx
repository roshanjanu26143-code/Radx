import { notFound } from 'next/navigation'
import { NotesPage } from '@/components/NotesPage'
import { findProduct, getSite, pageMeta } from '@/lib/content'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ product: string }> }
export async function generateMetadata({ params }: Props) { const p = findProduct(await getSite(), (await params).product); return p ? pageMeta('', `/${p.slug}/release-notes`, `Release notes | ${p.name}`, { fallbackDescription: `New features, improvements, fixes and security updates in every version of ${p.name} for Windows.` }) : {} }
export default async function ReleaseNotes({ params }: Props) { const p = findProduct(await getSite(), (await params).product); if (!p) notFound(); return <NotesPage product={p} release={p.latest ?? p.releases[0] ?? null} /> }
