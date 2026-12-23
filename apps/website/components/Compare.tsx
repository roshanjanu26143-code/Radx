'use client'
import Image from 'next/image'
import { useState } from 'react'

/** The same screen of the app in its light and dark theme, with a divider to drag. It never changes the website. */
export function Compare({ light, dark, name }: { light: string; dark: string; name: string }) {
  const [at, setAt] = useState(50); const sizes = '(max-width: 900px) 100vw, 860px'
  return <figure><div className="compare" style={{ '--at': `${at}%` } as React.CSSProperties}><Image src={light} alt={`${name} in the light theme`} width={2000} height={1250} sizes={sizes} /><Image src={dark} alt={`${name} in the dark theme`} width={2000} height={1250} sizes={sizes} />
    <input type="range" min={0} max={100} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-label="Compare the light and dark theme of the app" /><i><svg width="26" height="14" viewBox="0 0 26 14" fill="none" stroke="currentColor" strokeWidth="2.200" aria-hidden="true"><path d="M7 1L1 7l6 6M19 1l6 6-6 6" /></svg></i></div>
    <figcaption className="compare-ends"><span>Light</span><span>Dark</span></figcaption></figure>
}
