import Image from 'next/image'
import type { ReactNode } from 'react'

const INKS = { 1: ['#ffb627', '#ff9505', '#e2711d', '#cc5803'], 2: ['#ffc971', '#ff9505', '#e2711d', '#cc5803'], 3: ['#ffb627', '#ffc971', '#e2711d', '#cc5803'] } as const
/** The RADX rings, in the four colours that the ground (1 to 3) does not use. */
export const Rings = ({ on }: { on: 1 | 2 | 3 }) => <svg className="rings" viewBox="0 0 1000 500" aria-hidden="true">{[500, 385, 270, 155].map((r, i) => <circle key={r} cx="500" cy="500" r={r} fill={INKS[on][i]} />)}</svg>
/** The same rings as arches, tall enough to stand behind the picture on the home page. */
export const Arches = () => <svg className="rings" viewBox="0 0 1000 1100" aria-hidden="true">{[500, 432, 364, 296].map((r, i) => <path key={r} d={`M${500 - r} 1100V500a${r} ${r} 0 0 1 ${2 * r} 0V1100z`} fill={INKS[2][i]} />)}</svg>

/** A product picture inside a plain Windows-style frame. */
export function AppWindow({ src, alt, title = 'RADX', priority, sizes = '(max-width: 900px) 100vw, 1120px' }: { src: string; alt: string; title?: string; priority?: boolean; sizes?: string }) {
  return <figure className="window">
    <div className="window-bar" aria-hidden="true"><b>{title}</b><svg width="112" height="12" viewBox="0 0 112 12" fill="none" stroke="currentColor"><path d="M4 6.5h10M52 1.5h9v9h-9zM98 1.5l9 9m0-9l-9 9" /></svg></div>
    <Image src={src} alt={alt} width={2000} height={1250} sizes={sizes} quality={85} priority={priority} />
  </figure>
}
export const ChannelTag = ({ code, name }: { code: string; name?: string }) => <span className={`tag tag-ch-${code}`}>{name ?? code.charAt(0).toUpperCase() + code.slice(1)}</span>
export const Preparing = () => <div className="wrap section"><h1>This page is being prepared</h1><p className="lead">Please try again in a few minutes.</p></div>
export function PageHead({ title, lead, children }: { title: string; lead?: string; children?: ReactNode }) {
  return <header className="page-head g1"><Rings on={1} /><div className="wrap"><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}{children}</div></header>
}
export const Arrow = () => <svg className="arrow" width="18" height="12" viewBox="0 0 18 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M0 6h16M11 1l5 5-5 5" /></svg>
export const Down = () => <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 2v9M5 7.500l4 4 4-4M2.500 15.500h13" /></svg>
export const Windows = () => <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 0h7.5v7.5H0zM8.500 0H16v7.500H8.500zM0 8.500h7.500V16H0zM8.500 8.500H16V16H8.500z" /></svg>
