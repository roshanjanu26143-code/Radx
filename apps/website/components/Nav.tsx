'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

export function Nav({ products, prices }: { products: string[]; prices: string | null }) {
  const links = [['/products', 'Products'], ...(prices ? [[prices, 'Pricing']] : []), ['/support', 'Support'], ['/about', 'About']]
  const path = usePathname(); const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [path])
  useEffect(() => { if (!open) return; const f = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [open])
  return <><button className="menu-btn" aria-expanded={open} aria-controls="site-nav" onClick={() => setOpen(!open)}><svg width="20" height="14" viewBox="0 0 20 14" stroke="currentColor" strokeWidth="2" aria-hidden="true">{open ? <path d="M3 0l14 14M17 0L3 14" /> : <path d="M0 1h20M0 7h20M0 13h20" />}</svg><span className="sr">Menu</span></button>
    <nav id="site-nav" className={open ? 'open' : ''} aria-label="Main">{links.map(([to, label]) => <Link key={to} href={to} aria-current={path.startsWith(to) || (to === '/products' && path !== prices && products.includes(path.split('/')[1])) ? 'page' : undefined}>{label}</Link>)}<Link className="btn btn-small" href="/download">Download</Link></nav></>
}
