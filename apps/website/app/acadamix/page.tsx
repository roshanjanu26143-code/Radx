import Link from 'next/link'
import { Explorer } from '@/components/Explorer'
import { Arrow, Preparing, Strata, Windows } from '@/components/ui'
import { acadamix, getSite, pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('acadamix', '/acadamix', 'RADX Acadamix')
export default async function Acadamix() {
  const s = await getSite(); const c = s.pages.acadamix?.content; const p = acadamix(s); if (!c || !p) return <Preparing />
  return <><section className="hero hero-product"><div className="wrap hero-text"><h1>{c.hero.title}</h1><p className="lead">{c.hero.lead}</p><div className="actions"><a className="btn" href="#explore">Explore Acadamix<Arrow /></a><Link className="btn btn-quiet" href="/download"><Windows />Download for Windows</Link></div></div><Strata /></section>
    <section id="explore" className="wrap section"><div className="split"><h2>{c.explorer.title}</h2><p className="lead">{c.explorer.body}</p></div><Explorer features={p.features} /></section></>
}
