import Link from 'next/link'
import { Fragment } from 'react'
import { ProductPanels } from '@/components/Products'
import { AppWindow, Arches, Arrow, Preparing, Rings } from '@/components/ui'
import { getSite, pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('home', '/', 'RADX')
/** The company. Everything about one product is on the page of that product. */
export default async function Home() {
  const s = await getSite(); const c = s.pages.home?.content; if (!c) return <Preparing />
  const only = s.products.length === 1 ? s.products[0] : null; const pictured = s.products[0]?.name
  return <>
    <section className="hero poster g2"><div className="wrap"><h1>{String(c.hero.title).split(' ').map((w, i) => <Fragment key={i}>{i > 0 && ' '}<span>{w}</span></Fragment>)}</h1><p className="lead">{c.hero.lead}</p>
      <div className="actions"><Link className="btn" href={only ? `/${only.slug}` : '/products'}>{only ? `Explore ${only.name}` : 'See our products'}<Arrow /></Link><Link className="btn btn-quiet" href="/about">About {s.settings.company_name}</Link></div></div>
      <div className="poster-stage"><Arches />{c.hero.image && <AppWindow src={c.hero.image} title={pictured} alt={c.hero.image_alt ?? ''} priority />}</div></section>
    {c.hero.image && pictured && <p className="caption">{pictured} with sample data</p>}
    {c.products && <section className="wrap section"><h2 className="big"><b>{c.overview.title}.</b> {c.overview.body}</h2></section>}
    <div id="products"><h2 className="sr">{c.products?.title ?? 'Our products'}</h2><ProductPanels site={s} /></div>
    {c.products && !!c.benefits?.length && <section className="wrap section"><h2>What every {s.settings.company_name} product shares</h2><dl className="reasons">{c.benefits.map((b: any) => <div key={b.title}><dt>{b.title}</dt><dd>{b.text}</dd></div>)}</dl></section>}
    <section className="closing"><Rings on={2} /><div className="wrap"><h2>{c.support.title}</h2><p className="lead">{c.support.body}</p><Link className="btn" href="/support#contact">Contact us<Arrow /></Link></div></section>
  </>
}
