import Link from 'next/link'
import { PageHead } from '@/components/ui'

export default function NotFound() { return <PageHead title="This page does not exist" lead="The address may be old, or the version may no longer be public."><div className="actions"><Link className="btn" href="/">Go to the home page</Link><Link className="btn btn-quiet" href="/versions">See all versions</Link></div></PageHead> }
