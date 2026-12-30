import Image from 'next/image'
import Link from 'next/link'
import { getSite, pictureOf, pricesOf, type Product, type Site } from '@/lib/content'
import { rupees } from '@/lib/format'
import { devices } from './Release'
import { Arrow, Rings } from './ui'

/** The pages of one product. */
export async function ProductNav({ product, at }: { product: Product; at: string }) {
  const parts = [['', 'Overview'], ...(pricesOf(await getSite(), product.slug) ? [['pricing', 'Pricing']] : []), ['download', 'Download'], ['versions', 'Version history'], ['release-notes', 'Release notes']]
  return <nav className="product-nav" aria-label={product.name}><div className="wrap"><b>{product.name}</b>{parts.map(([k, label]) => <Link key={k} href={`/${product.slug}${k && `/${k}`}`} aria-current={k === at ? 'page' : undefined}>{label}</Link>)}</div></nav>
}

/** What can be downloaded today, in a few words. */
export const stateOf = (p: Product) => { const test = p.releases.find((r) => r.status === 'published' && r.channel !== 'stable'); return p.install ? `For ${devices(p)}` : p.latest ? `Version ${p.latest.version} for Windows` : test ? `Test version ${test.version} for Windows` : 'In preparation' }

/** One coloured panel for each product: what it is, everything in it and what it costs. */
export function ProductPanels({ site }: { site: Site }) {
  if (!site.products.length) return <div className="wrap section"><div className="empty"><h2>Products are being prepared</h2><p>Please try again in a few minutes.</p></div></div>
  return <>{site.products.map((p) => { const pic = pictureOf(p); const from = pricesOf(site, p.slug)?.plans.flatMap((x) => x.prices.filter((y) => y.interval === 'monthly').map((y) => y.net_paise)) ?? []
    return <section key={p.slug} className={pic ? 'panel' : 'panel plain'}>{pic && <Rings on={3} />}<div className="wrap">
      <div><p className="tag">{stateOf(p)}</p><h3>{p.name}</h3><p className="lead">{p.summary}</p>
        {from.length > 0 && <p className="from">From <b>{rupees(Math.min(...from))}</b> a month. <Link href={`/${p.slug}/pricing`}>See the prices<span className="sr"> of {p.name}</span></Link></p>}
        <div className="actions"><Link className="btn" href={`/${p.slug}`}>Explore {p.name}<Arrow /></Link><Link className="btn btn-quiet" href={`/${p.slug}/download`}>Downloads<span className="sr"> of {p.name}</span></Link></div></div>
      {pic && <Image className="shot" src={pic} alt={`${p.name} with sample data`} width={1440} height={900} sizes="(max-width: 900px) 130vw, 1000px" />}</div></section> })}</>
}
