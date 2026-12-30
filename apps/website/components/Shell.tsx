import Link from 'next/link'
import { pricesOf, type Site } from '@/lib/content'
import { Nav } from './Nav'

/** The RADX company logo. The master files are in /brand; the tile keeps the white and blue mark readable on every page colour. */
const MARK = 'M0 0h297l63 82-67 75-47-60H101v287H0zM465 0h128L317 319l50 65H242L134 245h115.5zM453 202l140 182H467l-81-106z'
const SQUARE = 'M125.5 122h105v96h-105z'
const LETTERS = 'M52 565V457H98.1Q120.7 457 133.2 467.4Q145.7 477.8 145.7 496.2Q145.7 508.2 139.9 516.9Q134.2 525.7 123.7 530.3Q113.3 534.9 98.7 534.9H65.9L77 524V565ZM120.7 565 93.7 525.8H120.3L147.7 565ZM77 526.7 65.9 515H97.4Q108.9 515 114.6 510Q120.3 505 120.3 496.2Q120.3 487.2 114.6 482.3Q108.9 477.4 97.4 477.4H65.9L77 465.5ZM160 565 208.1 457H232.8L281.1 565H254.9L215.4 469.7H225.3L185.6 565ZM184.1 541.9 190.7 522.9H246.2L253 541.9ZM302 565V457H351.1Q368.7 457 382.1 463.7Q395.5 470.4 403.1 482.5Q410.6 494.5 410.6 511Q410.6 527.4 403.1 539.5Q395.5 551.6 382.1 558.3Q368.7 565 351.1 565ZM327 544.5H349.8Q360.6 544.5 368.6 540.4Q376.5 536.3 380.9 528.7Q385.3 521.2 385.3 511Q385.3 500.7 380.9 493.2Q376.5 485.7 368.6 481.6Q360.6 477.5 349.8 477.5H327ZM426 565 472.4 501V519.2L428 457H456.4L487.1 500.4L475.2 500.5L505.5 457H532.6L488.5 518.1V500.2L535.2 565H506.4L474.6 519.2H486L454.7 565Z'
export const Logo = ({ size = 40 }: { size?: number }) => <svg className="logo" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true"><rect width="32" height="32" rx="7" fill="#232426" /><g transform="translate(3.5 7.9) scale(.04216)"><path d={MARK} fill="#F5FAFE" /><path d={SQUARE} fill="#4FC2F5" /></g></svg>
export const Letters = (props: { className?: string; width?: number; height?: number }) => <svg {...props} viewBox="52 457 484 108" fill="currentColor" aria-hidden="true"><path d={LETTERS} /></svg>
/** The Pricing link leads to the product with prices. When several have them, visitors choose the product first. */
const pricePage = (s: Site) => { const l = s.products.filter((p) => pricesOf(s, p.slug)); return l.length === 1 ? `/${l[0].slug}/pricing` : null }
export const Header = ({ site }: { site: Site }) => <header className="site-head"><div className="wrap"><Link href="/" className="brand" aria-label="RADX, home page"><Logo /><Letters className="brand-word" /></Link><Nav products={site.products.map((p) => p.slug)} prices={pricePage(site)} /></div></header>

export function Footer({ site }: { site: Site }) {
  const s = site.settings
  return <footer className="site-foot"><div className="wrap foot-grid">
    <div><p className="tagline">{s.tagline}</p></div>
    <nav aria-label="Products"><h2>Products</h2>{site.products.map((p) => <Link key={p.slug} href={`/${p.slug}`}>{p.name}</Link>)}<Link href="/products">All products</Link><Link href="/download">Download centre</Link></nav>
    <nav aria-label="Help"><h2>Help</h2><Link href="/support">Support</Link><Link href="/support#installation">Installation guide</Link><Link href="/support#requirements">System requirements</Link><Link href="/support#contact">Contact</Link></nav>
    <div><h2>Company</h2><Link href="/about">About RADX</Link><Link href="/privacy">Privacy</Link>{s.support_email && <a href={`mailto:${s.support_email}`}>{s.support_email}</a>}{s.support_phone && <a href={`tel:${s.support_phone.replace(/[^+\d]/g, '')}`}>{s.support_phone}</a>}{s.address && <p>{s.address}</p>}</div>
  </div><div className="wrap foot-end">© {new Date().getFullYear()} {s.company_name}. Windows is a trademark of Microsoft. Mac, iPhone and iPad are trademarks of Apple. Android is a trademark of Google.</div>
    <Letters className="wordmark" /></footer>
}
