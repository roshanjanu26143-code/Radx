import Link from 'next/link'
import { Fragment } from 'react'
import { ProductList } from '@/components/Products'
import { AppWindow, Arrow, Preparing, Strata } from '@/components/ui'
import { getSite, pageMeta } from '@/lib/content'

export const generateMetadata = () => pageMeta('home', '/', 'RADX')
/** The company. Everything about one product is on the page of that product. */
export default async function Home() {
  const s = await getSite(); const c = s.pages.home?.content; if (!c) return <Preparing />
  const only = s.products.length === 1 ? s.products[0] : null; const pictured = s.products[0]?.name
  return <>
    <section className="hero"><div className="wrap hero-text"><p className="hero-name">{s.settings.company_name}</p><h1>{String(c.hero.title).split(' ').map((w, i) => <Fragment key={i}>{i > 0 && ' '}<span>{w}</span></Fragment>)}</h1><p className="lead">{c.hero.lead}</p>
      <div className="actions"><Link className="btn" href={only ? `/${only.slug}` : '/products'}>{only ? `Explore ${only.name}` : 'See our products'}<Arrow /></Link><Link className="btn btn-quiet" href="/about">About {s.settings.company_name}</Link></div></div>
      <div className="hero-stage"><Strata />{c.hero.image && <div className="wrap"><AppWindow src={c.hero.image} title={pictured} dark={c.hero.image === '/screens/dashboard.webp' ? '/screens/dashboard-dark.webp' : undefined} alt={c.hero.image_alt ?? ''} priority />{pictured && <p className="caption">{pictured} with sample data</p>}</div>}</div></section>
    {c.products && <section className="wrap section split"><h2>{c.overview.title}</h2><p className="lead">{c.overview.body}</p></section>}
    <section id="products" className="band"><div className="wrap section"><div className="split"><h2>{c.products?.title ?? 'Our products'}</h2><p className="lead">{c.products?.body}</p></div><ProductList products={s.products} /></div></section>
    {c.products && !!c.benefits?.length && <section className="wrap section"><h2>What every {s.settings.company_name} product shares</h2><dl className="benefits">{c.benefits.map((b: any) => <div key={b.title}><dt>{b.title}</dt><dd>{b.text}</dd></div>)}</dl></section>}
    <section className="closing"><Strata /><div className="wrap"><h2>{c.support.title}</h2><p className="lead">{c.support.body}</p><Link className="btn btn-ink" href="/support#contact">Contact us<Arrow /></Link></div></section>
  </>
}
