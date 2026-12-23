import Link from 'next/link'
import { pricesOf, type Site } from '@/lib/content'
import { Nav } from './Nav'

export const Logo = () => <svg className="logo" viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#1f0e00" /><path d="M9 23V9h7.2c3.2 0 5.3 1.9 5.3 4.600 0 2-1.100 3.400-2.900 4.100L22.500 23h-3.700l-3.400-4.800H12.400V23zm3.400-7.700h3.600c1.300 0 2.100-.7 2.100-1.800s-.8-1.800-2.100-1.800h-3.600z" fill="#FF9505" /></svg>
/** The Pricing link leads to the product with prices. When several have them, visitors choose the product first. */
const pricePage = (s: Site) => { const l = s.products.filter((p) => pricesOf(s, p.slug)); return l.length === 1 ? `/${l[0].slug}/pricing` : null }
export const Header = ({ site }: { site: Site }) => <header className="site-head"><div className="wrap"><Link href="/" className="brand" aria-label="RADX, home page"><Logo />RADX</Link><Nav products={site.products.map((p) => p.slug)} prices={pricePage(site)} /></div></header>

export function Footer({ site }: { site: Site }) {
  const s = site.settings
  return <footer className="site-foot"><div className="wrap foot-grid">
    <div><p className="tagline">{s.tagline}</p></div>
    <nav aria-label="Products"><h2>Products</h2>{site.products.map((p) => <Link key={p.slug} href={`/${p.slug}`}>{p.name}</Link>)}<Link href="/products">All products</Link><Link href="/download">Download centre</Link></nav>
    <nav aria-label="Help"><h2>Help</h2><Link href="/support">Support</Link><Link href="/support#installation">Installation guide</Link><Link href="/support#requirements">System requirements</Link><Link href="/support#contact">Contact</Link></nav>
    <div><h2>Company</h2><Link href="/about">About RADX</Link><Link href="/privacy">Privacy</Link>{s.support_email && <a href={`mailto:${s.support_email}`}>{s.support_email}</a>}{s.support_phone && <a href={`tel:${s.support_phone.replace(/[^+\d]/g, '')}`}>{s.support_phone}</a>}{s.address && <p>{s.address}</p>}</div>
  </div><div className="wrap foot-end">© {new Date().getFullYear()} {s.company_name}. Windows is a trademark of Microsoft.</div>
    <svg className="wordmark" viewBox="0 0 1000 190" fill="none" stroke="currentColor" strokeWidth="52" aria-hidden="true"><path d="M36 210V36h112a46 46 0 0 1 0 92H36m92 0l76 90M254 220L346 24l92 196M300 166h92M508 236V36h60a92 92 0 0 1 0 184h-60M738 14l220 212M958 14L738 226" /></svg></footer>
}
