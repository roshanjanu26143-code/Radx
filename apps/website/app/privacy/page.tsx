import { TextPage } from '@/components/TextPage'
import { pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('privacy', '/privacy', 'Privacy')
export default function Page() { return <TextPage name="privacy" /> }
