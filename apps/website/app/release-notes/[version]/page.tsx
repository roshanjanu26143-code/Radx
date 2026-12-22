import { notFound } from 'next/navigation'
import { NotesPage } from '@/components/NotesPage'
import { acadamix, getSite, pageMeta } from '@/lib/content'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ version: string }> }
/** Public versions only: a draft, testing or withdrawn version answers "not found", like one that never existed. */
const find = async (params: Props['params']) => { const { version } = await params; const p = acadamix(await getSite()); return { p, r: p?.releases.find((x) => x.version === version) ?? null } }
export async function generateMetadata({ params }: Props) { const { r } = await find(params); return r ? pageMeta('release-notes', `/release-notes/${r.version}`, '', { title: `${r.version} release notes | RADX Acadamix`, description: r.summary || undefined }) : {} }
export default async function VersionNotes({ params }: Props) { const { p, r } = await find(params); if (!r) notFound(); return <NotesPage product={p} release={r} /> }
