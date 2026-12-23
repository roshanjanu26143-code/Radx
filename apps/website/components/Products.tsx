import Image from 'next/image'
import Link from 'next/link'
import { pictureOf, type Product } from '@/lib/content'
import { Arrow } from './ui'

const PARTS = [['', 'Overview'], ['download', 'Download'], ['versions', 'Version history'], ['release-notes', 'Release notes']]
/** The pages of one product. */
export const ProductNav = ({ product, at }: { product: Product; at: string }) => <nav className="product-nav" aria-label={product.name}><div className="wrap"><b>{product.name}</b>{PARTS.map(([k, label]) => <Link key={k} href={`/${product.slug}${k && `/${k}`}`} aria-current={k === at ? 'page' : undefined}>{label}</Link>)}</div></nav>

/** What can be downloaded today, in a few words. */
export const stateOf = (p: Product) => { const test = p.releases.find((r) => r.status === 'published' && r.channel !== 'stable'); return p.latest ? `Version ${p.latest.version} for Windows` : test ? `Test version ${test.version} for Windows` : 'Windows app in preparation' }

export function ProductList({ products }: { products: Product[] }) {
  if (!products.length) return <div className="empty"><h2>Products are being prepared</h2><p>Please try again in a few minutes.</p></div>
  return <ul className="products">{products.map((p) => { const pic = pictureOf(p); return <li key={p.slug} className={pic ? '' : 'plain'}>
    <div><p className={`tag${p.latest ? ' tag-available' : ''}`}>{stateOf(p)}</p><h3>{p.name}</h3><p className="lead">{p.summary}</p><p className="product-links"><Link className="more" href={`/${p.slug}`}>Explore {p.name}<Arrow /></Link><Link href={`/${p.slug}/download`}>Downloads<span className="sr"> of {p.name}</span></Link></p></div>
    {pic && <Image className="shot" src={pic} alt={`${p.name} with sample data`} width={1440} height={900} sizes="(max-width: 900px) 100vw, 640px" />}</li> })}</ul>
}
