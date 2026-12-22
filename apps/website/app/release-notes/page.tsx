import { NotesPage } from '@/components/NotesPage'
import { acadamix, getSite, pageMeta } from '@/lib/content'

/** Made for every visit, so a withdrawn version disappears at once. */
export const dynamic = 'force-dynamic'
export const generateMetadata = () => pageMeta('release-notes', '/release-notes', 'Release notes', { title: 'Release notes | RADX Acadamix', description: 'New features, improvements, fixes and security updates in every version of RADX Acadamix for Windows.' })
export default async function ReleaseNotes() { const p = acadamix(await getSite()); return <NotesPage product={p} release={p?.latest ?? p?.releases[0] ?? null} /> }
