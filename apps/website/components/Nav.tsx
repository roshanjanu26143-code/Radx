'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

const LINKS = [['/products', 'Products'], ['/support', 'Support'], ['/about', 'About']]
export function Nav({ products }: { products: string[] }) {
  const path = usePathname(); const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [path])
  useEffect(() => { if (!open) return; const f = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [open])
  return <><button className="menu-btn" aria-expanded={open} aria-controls="site-nav" onClick={() => setOpen(!open)}><svg width="20" height="14" viewBox="0 0 20 14" stroke="currentColor" strokeWidth="2" aria-hidden="true">{open ? <path d="M3 0l14 14M17 0L3 14" /> : <path d="M0 1h20M0 7h20M0 13h20" />}</svg><span className="sr">Menu</span></button>
    <nav id="site-nav" className={open ? 'open' : ''} aria-label="Main">{LINKS.map(([to, label]) => <Link key={to} href={to} aria-current={path.startsWith(to) || (to === '/products' && products.includes(path.split('/')[1])) ? 'page' : undefined}>{label}</Link>)}<ThemeButton /><Link className="btn btn-small" href="/download">Download</Link></nav></>
}
function ThemeButton() {
  const flip = () => {
    const d = document.documentElement; const now = d.dataset.theme ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); const next = now === 'dark' ? 'light' : 'dark'
    d.dataset.theme = next; try { localStorage.setItem('radx-site-theme', next) } catch { /* private window: the choice lasts for this page only */ }
  }
  return <button className="theme-btn" onClick={flip} aria-label="Switch between light and dark"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.200" fill="none" stroke="currentColor" strokeWidth="1.800" /><path d="M10 2.800a7.200 7.200 0 0 1 0 14.400z" fill="currentColor" /></svg></button>
}
