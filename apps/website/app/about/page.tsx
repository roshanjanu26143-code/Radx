import { TextPage } from '@/components/TextPage'
import { pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('about', '/about', 'About RADX')
export default function Page() { return <TextPage name="about" /> }
