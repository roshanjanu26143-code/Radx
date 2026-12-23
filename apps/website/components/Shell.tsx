import Link from 'next/link'
import type { Site } from '@/lib/content'
import { Nav } from './Nav'
import { Strata } from './ui'

export const Logo = () => <svg className="logo" viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#111318" /><path d="M9 23V9h7.2c3.2 0 5.3 1.9 5.3 4.600 0 2-1.100 3.400-2.900 4.100L22.500 23h-3.700l-3.400-4.800H12.400V23zm3.400-7.700h3.600c1.300 0 2.100-.7 2.100-1.800s-.8-1.800-2.100-1.800h-3.600z" fill="#FF9505" /></svg>
export const Header = ({ site }: { site: Site }) => <header className="site-head"><div className="wrap"><Link href="/" className="brand" aria-label="RADX, home page"><Logo />RADX</Link><Nav products={site.products.map((p) => p.slug)} /></div></header>

export function Footer({ site }: { site: Site }) {
  const s = site.settings
  return <footer className="site-foot"><Strata className="strata-line" /><div className="wrap foot-grid">
    <div><p className="brand"><Logo />{s.company_name}</p><p className="tagline">{s.tagline}</p></div>
    <nav aria-label="Products"><h2>Products</h2>{site.products.map((p) => <Link key={p.slug} href={`/${p.slug}`}>{p.name}</Link>)}<Link href="/products">All products</Link><Link href="/download">Download centre</Link></nav>
    <nav aria-label="Help"><h2>Help</h2><Link href="/support">Support</Link><Link href="/support#installation">Installation guide</Link><Link href="/support#requirements">System requirements</Link><Link href="/support#contact">Contact</Link></nav>
    <div><h2>Company</h2><Link href="/about">About RADX</Link><Link href="/privacy">Privacy</Link>{s.support_email && <a href={`mailto:${s.support_email}`}>{s.support_email}</a>}{s.support_phone && <a href={`tel:${s.support_phone.replace(/[^+\d]/g, '')}`}>{s.support_phone}</a>}{s.address && <p>{s.address}</p>}</div>
  </div><div className="wrap foot-end">© {new Date().getFullYear()} {s.company_name}. Windows is a trademark of Microsoft.</div></footer>
}
