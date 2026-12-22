import Image from 'next/image'
import type { ReactNode } from 'react'

/** The five RADX colours as solid layers. */
export const Strata = ({ className = '' }: { className?: string }) => <div className={`strata ${className}`} aria-hidden="true"><i /><i /><i /><i /><i /></div>

/** A product picture inside a plain Windows-style frame. */
export function AppWindow({ src, alt, title = 'RADX Acadamix', priority, dark, sizes = '(max-width: 900px) 100vw, 1100px' }: { src: string; alt: string; title?: string; priority?: boolean; dark?: string; sizes?: string }) {
  return <figure className="window">
    <div className="window-bar" aria-hidden="true"><b>{title}</b><svg width="112" height="12" viewBox="0 0 112 12" fill="none" stroke="currentColor"><path d="M4 6.5h10M52 1.5h9v9h-9zM98 1.5l9 9m0-9l-9 9" /></svg></div>
    <Image className={dark ? 'only-light' : undefined} src={src} alt={alt} width={2000} height={1250} sizes={sizes} quality={85} priority={priority} />
    {dark && <Image className="only-dark" src={dark} alt={alt} width={2000} height={1250} sizes={sizes} quality={85} />}
  </figure>
}
export const Shot = ({ src, alt, sizes }: { src: string; alt: string; sizes?: string }) => <Image className="shot" src={src} alt={alt} width={1440} height={900} sizes={sizes ?? '(max-width: 900px) 100vw, 720px'} />

const STATUS = { available: 'Available', beta: 'Beta', coming_soon: 'Coming soon' } as const
export const FeatureStatus = ({ value }: { value: keyof typeof STATUS }) => <span className={`tag tag-${value}`}>{STATUS[value] ?? STATUS.coming_soon}</span>
export const ChannelTag = ({ code, name }: { code: string; name?: string }) => <span className={`tag tag-ch-${code}`}>{name ?? code.charAt(0).toUpperCase() + code.slice(1)}</span>
export const Preparing = () => <div className="wrap section"><h1>This page is being prepared</h1><p className="lead">Please try again in a few minutes.</p></div>
export function PageHead({ title, lead, children }: { title: string; lead?: string; children?: ReactNode }) {
  return <header className="page-head"><div className="wrap"><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}{children}</div><Strata className="strata-line" /></header>
}
export const Arrow = () => <svg className="arrow" width="18" height="12" viewBox="0 0 18 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M0 6h16M11 1l5 5-5 5" /></svg>
export const Windows = () => <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 0h7.5v7.5H0zM8.5 0H16v7.5H8.500zM0 8.500h7.500V16H0zM8.500 8.500H16V16H8.500z" /></svg>
